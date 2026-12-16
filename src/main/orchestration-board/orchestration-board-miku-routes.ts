import { mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { assembleSubtaskLaunchPrompt } from '../../shared/orchestration-board/orchestration-board-prompt'
import type {
  BigTaskTopology,
  FeishuMessageOrigin,
  MikuDispatchResult,
  OrchestrationBoardState,
  RichAttachment,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import { appendTurnToSubtask } from '../../shared/orchestration-board/orchestration-routing-mutations'
import {
  resolveRequestedEngineForDispatch,
  type RawEngineHint
} from '../../shared/orchestration-board/orchestration-engine-resolver'
import {
  buildRoutingProfile,
  ensureBoardRoutingProfiles
} from '../../shared/orchestration-board/orchestration-routing-profile'
import { enqueueSubtaskInBigTask } from '../../shared/orchestration-board/orchestration-slot-scheduler'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { broadcastLaunchSubtask, dispatchToMiku } from './orchestration-board-miku'
import { createOrAdoptBigTaskForRequirement } from './orchestration-board-miku-helpers'
import { sendPromptToStructuredSession } from './orchestration-board-session-delivery'
import { boardMikuRoutesDir, orchestrationBoardStore } from './orchestration-board-store'

export type MikuRouteDecision = {
  stagingCardId: string
  action?: 'append_subtask' | 'create_subtask' | 'create_big_task' | 'ephemeral_query'
  requirementId?: string
  bigTaskId?: string
  newBigTaskTitle?: string
  newBigTaskTopology?: BigTaskTopology
  targetSubtaskId?: string
  title?: string
  domainTags?: string[]
  scopeSummary?: string
  reason?: string
  engine?: RawEngineHint | null
}

export type MikuRouteProcessorDeps = {
  getState: () => Promise<OrchestrationBoardState>
  replaceState: (next: OrchestrationBoardState) => Promise<OrchestrationBoardState>
  sendToExistingSession: (input: {
    sessionId: string
    prompt: string
    attachments?: readonly RichAttachment[]
  }) => Promise<{ ok: boolean; error?: string }>
  emitLaunchSubtask: (subtaskId: string) => void
  onFeishuRouteApplied?: (origin: FeishuMessageOrigin, text: string) => Promise<unknown>
}

/** Apply a routing JSON dropped by Miku into miku-routes/: enqueue staging card and deliver into slot. */
export async function applyMikuRouteDecision(
  deps: MikuRouteProcessorDeps,
  decision: MikuRouteDecision
): Promise<{ ok: boolean; subtaskId: string | null; deliveredInMain: boolean }> {
  const now = Date.now()
  const state = ensureBoardRoutingProfiles(await deps.getState(), now)
  const card = state.stagingCards.find((item) => item.id === decision.stagingCardId)
  if (!card) {
    return { ok: false, subtaskId: null, deliveredInMain: false }
  }

  if (decision.action === 'append_subtask' && decision.targetSubtaskId) {
    const targetSub = state.subtasks.find((item) => item.id === decision.targetSubtaskId)
    const targetBt = targetSub
      ? state.bigTasks.find((bt) => bt.id === targetSub.bigTaskId)
      : undefined
    if (targetSub && targetBt) {
      const req = state.requirements.find((r) => r.id === targetBt.requirementId) ?? null
      const appended = appendTurnToSubtask(state, {
        subtaskId: targetSub.id,
        note: card.body || card.title,
        attachments: card.attachments,
        feishuOrigin: card.feishuOrigin,
        extraDomainTags: decision.domainTags,
        scopeSummary: decision.scopeSummary,
        now
      })
      const cleaned: OrchestrationBoardState = {
        ...appended.state,
        stagingCards: appended.state.stagingCards.filter((item) => item.id !== card.id)
      }
      await deps.replaceState(cleaned)
      let deliveredInMain = false
      if (appended.reusedSlot) {
        if (appended.reusedSlot.sessionId) {
          const sameSession =
            appended.subtask.runs.filter((run) => run.sessionId === appended.reusedSlot!.sessionId)
              .length > 1
          const prompt = sameSession
            ? `[任务 #${appended.subtask.seq} 追加指令]\n${(card.body || card.title).trim()}`
            : assembleSubtaskLaunchPrompt({
                state: cleaned,
                requirement: req,
                bigTask: targetBt,
                subtask: appended.subtask,
                extraNote: card.body || card.title
              })
          const sent = await deps.sendToExistingSession({
            sessionId: appended.reusedSlot.sessionId,
            prompt,
            attachments: card.attachments
          })
          deliveredInMain = sent.ok
        }
        if (!deliveredInMain) {
          deps.emitLaunchSubtask(appended.subtask.id)
        }
      }
      if (card.feishuOrigin && deps.onFeishuRouteApplied) {
        const target = [req?.name, targetBt.title].filter(Boolean).join(' / ')
        void deps
          .onFeishuRouteApplied(
            card.feishuOrigin,
            `Miku 已完成识别，已追加至「${target || '默认需求'}」任务 #${appended.subtask.seq}${deliveredInMain ? '，已投递至原会话' : appended.reusedSlot ? '，等待启动确认' : '（排队中）'}。`
          )
          .catch(() => undefined)
      }
      return { ok: true, subtaskId: appended.subtask.id, deliveredInMain }
    }
  }

  let workingState = state
  const requestedEngine = resolveRequestedEngineForDispatch(
    workingState,
    `${card.title}\n${card.body}`,
    decision.engine
  )
  let targetBt =
    (decision.bigTaskId
      ? workingState.bigTasks.find((bt) => bt.id === decision.bigTaskId)
      : undefined) ??
    (decision.requirementId
      ? workingState.bigTasks
          .filter((bt) => bt.requirementId === decision.requirementId)
          .sort((a, b) => a.order - b.order)[0]
      : undefined)
  let createdBigTask = false
  if (
    decision.action === 'create_big_task' &&
    decision.requirementId &&
    decision.newBigTaskTitle?.trim()
  ) {
    const adopted = createOrAdoptBigTaskForRequirement(workingState, {
      requirementId: decision.requirementId,
      title: decision.newBigTaskTitle,
      topology: decision.newBigTaskTopology,
      domainTags: decision.domainTags,
      defaultEngine: requestedEngine,
      now
    })
    workingState = adopted.state
    targetBt = adopted.bigTask
    createdBigTask = adopted.created
  }
  if (!targetBt) {
    return { ok: false, subtaskId: null, deliveredInMain: false }
  }
  const req = workingState.requirements.find((r) => r.id === targetBt.requirementId) ?? null
  const ephemeral = decision.action === 'ephemeral_query'
  const cleanTitle = decision.title?.trim() || card.title
  const routingProfile = buildRoutingProfile({
    title: cleanTitle,
    notes: card.body,
    extraDomainTags: decision.domainTags,
    scopeSummary: decision.scopeSummary,
    intentKind: ephemeral ? 'ephemeral' : undefined,
    now
  })
  const {
    state: enqueued,
    subtask,
    reusedSlot
  } = enqueueSubtaskInBigTask(workingState, {
    bigTaskId: targetBt.id,
    title: cleanTitle,
    notes: card.body,
    ...(requestedEngine ? { engine: requestedEngine } : {}),
    attachments: card.attachments,
    feishuOrigin: card.feishuOrigin,
    ephemeral,
    routingProfile,
    now
  })
  const cleaned: OrchestrationBoardState = {
    ...enqueued,
    stagingCards: enqueued.stagingCards.filter((item) => item.id !== card.id)
  }
  await deps.replaceState(cleaned)

  let deliveredInMain = false
  if (reusedSlot) {
    if (reusedSlot.sessionId) {
      const prompt = assembleSubtaskLaunchPrompt({
        state: cleaned,
        requirement: req,
        bigTask: targetBt,
        subtask
      })
      const sent = await deps.sendToExistingSession({
        sessionId: reusedSlot.sessionId,
        prompt,
        attachments: subtask.attachments
      })
      deliveredInMain = sent.ok
    }
    if (!deliveredInMain) {
      deps.emitLaunchSubtask(subtask.id)
    }
  }
  if (card.feishuOrigin && deps.onFeishuRouteApplied) {
    const target = [req?.name, targetBt.title].filter(Boolean).join(' / ')
    const prefix = createdBigTask ? 'Miku 已完成识别并新建大任务，归入' : 'Miku 已完成识别，已归入'
    void deps
      .onFeishuRouteApplied(
        card.feishuOrigin,
        `${prefix}「${target || '默认需求'}」任务 #${subtask.seq}${reusedSlot ? '，等待启动确认' : '（排队中）'}。`
      )
      .catch(() => undefined)
  }
  return { ok: true, subtaskId: subtask.id, deliveredInMain }
}

export function dispatchStagingCardToMiku(
  runtime: OrcaRuntimeService | undefined,
  card: StagingCard
): Promise<MikuDispatchResult> {
  return dispatchToMiku(runtime, {
    title: card.title,
    text: card.body,
    attachments: card.attachments,
    source: card.source,
    feishuOrigin: card.feishuOrigin,
    stagingCardId: card.id,
    preferredRequirementId: card.requirementId,
    gumiHint: card.suggestion ? { ...card.suggestion, summary: card.summary } : null,
    emitLaunchEvent: true
  })
}

let routeWatcherTimer: NodeJS.Timeout | null = null
let processingRoutes = false

export function installMikuRouteWatcher(
  runtime?: OrcaRuntimeService,
  options?: { replyToFeishu?: (origin: FeishuMessageOrigin, text: string) => Promise<unknown> }
): void {
  if (routeWatcherTimer) {
    return
  }
  const scan = async () => {
    if (processingRoutes) {
      return
    }
    processingRoutes = true
    try {
      const dir = boardMikuRoutesDir()
      await mkdir(dir, { recursive: true })
      const files = (await readdir(dir)).filter((name) => name.endsWith('.json'))
      for (const file of files) {
        const fullPath = join(dir, file)
        try {
          const raw = await readFile(fullPath, 'utf8')
          const decision = JSON.parse(raw) as MikuRouteDecision
          if (decision && typeof decision.stagingCardId === 'string') {
            await applyMikuRouteDecision(
              {
                getState: () => orchestrationBoardStore.getState(),
                replaceState: (next) => orchestrationBoardStore.replaceState(next),
                sendToExistingSession: (req) => sendPromptToStructuredSession(runtime, req),
                emitLaunchSubtask: broadcastLaunchSubtask,
                onFeishuRouteApplied: options?.replyToFeishu
              },
              decision
            )
          }
          await unlink(fullPath).catch(() => undefined)
        } catch {
          // A partial file or revision conflict can be retried while the staging card exists.
          continue
        }
      }
    } catch {
      // Ignore transient filesystem errors during polling.
    } finally {
      processingRoutes = false
    }
  }
  void scan()
  routeWatcherTimer = setInterval(() => void scan(), 1000)
}
