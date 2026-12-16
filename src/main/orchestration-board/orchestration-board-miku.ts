import type {
  FeishuMessageOrigin,
  GumiPreTriageHint,
  MikuDispatchResult,
  OrchestrationBoardState,
  RichAttachment,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import { resolveMikuDispatchTarget } from '../../shared/orchestration-board/orchestration-miku-router'
import { parseExplicitEngineFromText } from '../../shared/orchestration-board/orchestration-engine-resolver'
import { ensureBoardRoutingProfiles } from '../../shared/orchestration-board/orchestration-routing-profile'
import {
  detectExplicitSubtaskRef,
  hasMultiRequirementConflictOrMikuAsk
} from '../../shared/orchestration-board/orchestration-routing-recall'
import { enqueueSubtaskInBigTask } from '../../shared/orchestration-board/orchestration-slot-scheduler'
import { broadcastLaunchSubtask, buildMikuBotSender } from './orchestration-board-miku-sender'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  deliverSubtaskStateAndPrompt,
  ensureBigTaskForRequirement,
  stripStagingCard
} from './orchestration-board-miku-helpers'
import {
  executeCorrelatedSubtaskDispatch,
  isSingleEmptyPreferredTarget,
  resolveGumiHintForDispatch
} from './orchestration-board-miku-dedup'
import {
  executeAppendToSubtaskDispatch,
  executeCreateOrEphemeralDispatch,
  executeMikuEscalation
} from './orchestration-board-miku-executors'
import { sendPromptToStructuredSession } from './orchestration-board-session-delivery'
import { boardMikuRoutesDir, orchestrationBoardStore } from './orchestration-board-store'
import {
  runStrongSingleShotTriage,
  TRIAGE_AUTO_CONFIDENCE_THRESHOLD,
  type StrongTriageDecision
} from './orchestration-board-triage-llm'

export { broadcastLaunchSubtask }

export type DispatchToMikuInput = {
  text: string
  title?: string
  attachments?: RichAttachment[]
  source?: StagingCard['source']
  feishuOrigin?: FeishuMessageOrigin | null
  stagingCardId?: string | null
  preferredRequirementId?: string | null
  gumiHint?: GumiPreTriageHint | null
  emitLaunchEvent?: boolean
}

export type MikuDispatcherDeps = {
  getState: () => Promise<OrchestrationBoardState>
  replaceState: (next: OrchestrationBoardState) => Promise<OrchestrationBoardState>
  sendToMikuBot: (
    prompt: string,
    images?: readonly { path: string }[]
  ) => Promise<{ ok: boolean; sessionId: string | null; error?: string }>
  sendToExistingSession: (input: {
    sessionId: string
    prompt: string
    attachments?: readonly RichAttachment[]
  }) => Promise<{ ok: boolean; error?: string }>
  emitLaunchSubtask: (subtaskId: string) => void
  mikuRoutesDir: string
  runStrongTriage?: (input: {
    state: OrchestrationBoardState
    title: string
    body: string
    preferredRequirementId?: string | null
    gumiHint?: GumiPreTriageHint | null
    now?: number
  }) => Promise<StrongTriageDecision | null>
  /** Set true in unit tests to skip background fast-LLM title refinement. */
  skipLabelRefine?: boolean
  /** Optional runtime for binding intake Bot memory loop during label refinement. */
  runtime?: OrcaRuntimeService
}

export async function executeMikuDispatch(
  deps: MikuDispatcherDeps,
  input: DispatchToMikuInput
): Promise<MikuDispatchResult> {
  const now = Date.now()
  const body = input.text.trim()
  const title =
    input.title?.trim() ||
    (body.split('\n').find((line) => line.trim()) || 'Miku 派发任务').trim().slice(0, 30)
  const attachments = input.attachments ?? []
  let state = ensureBoardRoutingProfiles(await deps.getState(), now)
  const gumiHint = resolveGumiHintForDispatch(state, input)

  const escalateToMiku = (reason: string) =>
    executeMikuEscalation({ deps, input, state, title, body, attachments, reason, gumiHint, now })

  // 1. 0ms explicit `#seq` direct append.
  const explicitSub = detectExplicitSubtaskRef(body || title, state)
  if (explicitSub) {
    const appended = await executeAppendToSubtaskDispatch({
      deps,
      input,
      state,
      targetSub: explicitSub,
      body,
      title,
      attachments,
      reason: `显式指定归入任务 #${explicitSub.seq}`,
      decisionMode: 'explicit_ref',
      confidence: 1,
      canSplitAsNew: false,
      now
    })
    if (appended) {
      return appended
    }
  }

  // 1.5 Deterministic Feishu thread/forward & content-overlap dedup to prevent twin subtasks (#43 + #44).
  const correlated = await executeCorrelatedSubtaskDispatch({
    deps,
    input,
    state,
    body,
    title,
    attachments,
    gumiHint,
    now
  })
  if (correlated) {
    return correlated
  }

  // 2. Image attachments escalate to full Miku Bot for multimodal inspection.
  const preferredReq = input.preferredRequirementId
    ? state.requirements.find((r) => r.id === input.preferredRequirementId)
    : undefined
  const preferredHasSingleTarget = isSingleEmptyPreferredTarget(state, input.preferredRequirementId)
  if (
    !preferredHasSingleTarget &&
    deps.runStrongTriage &&
    attachments.some((att) => att.kind === 'image' && Boolean(att.path))
  ) {
    return escalateToMiku('含图片附件，已交由 Miku 看图识别并分配')
  }

  // 3. Strong single-shot JSON triage with hidden routing profiles.
  const triageArgs = {
    state,
    title,
    body,
    preferredRequirementId: input.preferredRequirementId,
    gumiHint,
    now
  }
  const llmDecision =
    !preferredHasSingleTarget && deps.runStrongTriage
      ? await deps.runStrongTriage(triageArgs).catch(() => null)
      : null

  if (deps.runStrongTriage && !preferredHasSingleTarget) {
    const latest = ensureBoardRoutingProfiles(await deps.getState(), Date.now())
    const source = state.stagingCards.find((card) => card.id === input.stagingCardId)
    if (
      source &&
      !latest.stagingCards.some(
        (card) =>
          card.id === source.id &&
          card.body === source.body &&
          card.requirementId === source.requirementId &&
          card.pendingMiku === source.pendingMiku
      )
    ) {
      throw new Error('待办已变更或已被处理，请重新确认归属')
    }
    state = latest
  }
  if (llmDecision) {
    if (
      llmDecision.action === 'escalate_miku' ||
      llmDecision.confidence < TRIAGE_AUTO_CONFIDENCE_THRESHOLD
    ) {
      if (!preferredReq) {
        return escalateToMiku(llmDecision.reason || '语义路由置信度不足，已交由 Miku 识别并分配')
      }
    } else if (llmDecision.action === 'append_subtask' && llmDecision.targetSubtaskId) {
      const targetSub = state.subtasks.find((s) => s.id === llmDecision.targetSubtaskId)
      if (targetSub) {
        const appended = await executeAppendToSubtaskDispatch({
          deps,
          input,
          state,
          targetSub,
          body,
          title,
          attachments,
          reason: llmDecision.reason || `归入已有任务 #${targetSub.seq}`,
          decisionMode: 'llm_router',
          confidence: llmDecision.confidence,
          canSplitAsNew: true,
          extraDomainTags: llmDecision.domainTags,
          scopeSummary: llmDecision.scopeSummary,
          now
        })
        if (appended) {
          return appended
        }
      }
    } else {
      const req = llmDecision.requirementId
        ? state.requirements.find((r) => r.id === llmDecision.requirementId)
        : undefined
      if (req) {
        return executeCreateOrEphemeralDispatch({
          deps,
          input,
          state,
          requirement: req,
          decision: llmDecision,
          fallbackTitle: title,
          body,
          attachments,
          now
        })
      }
    }
  }

  // 4. Offline/fallback path: never short-circuit on multi-requirement conflict or explicit Miku ask.
  if (
    !input.preferredRequirementId &&
    hasMultiRequirementConflictOrMikuAsk(`${title}\n${body}`, state.requirements)
  ) {
    return escalateToMiku('检测到多需求冲突或显式请求 Miku 裁决，已交由 Miku 识别并分配')
  }

  const resolution = resolveMikuDispatchTarget(state, {
    title,
    body,
    preferredRequirementId: input.preferredRequirementId
  })

  if (!resolution) {
    return escalateToMiku('未命中明确需求关键词，已交由 Miku 识别并分配')
  }

  const requestedEngine = parseExplicitEngineFromText(`${title}\n${body}`, state)
  const ensured = ensureBigTaskForRequirement(
    state,
    resolution.requirement.id,
    resolution.bigTask?.id ?? null,
    now,
    requestedEngine
  )
  const enqueued = enqueueSubtaskInBigTask(ensured.state, {
    bigTaskId: ensured.bigTask.id,
    title,
    notes: body,
    ...(requestedEngine ? { engine: requestedEngine } : {}),
    attachments,
    feishuOrigin: input.feishuOrigin ?? null,
    now
  })
  const deliveredInMain = await deliverSubtaskStateAndPrompt({
    deps,
    input,
    cleanedState: stripStagingCard(enqueued.state, input.stagingCardId),
    requirement: resolution.requirement,
    bigTask: ensured.bigTask,
    subtask: enqueued.subtask,
    reusedSlot: enqueued.reusedSlot
  })
  return {
    outcome: enqueued.reusedSlot ? 'enqueued_running' : 'enqueued_waiting',
    requirementId: resolution.requirement.id,
    requirementName: resolution.requirement.name,
    bigTaskId: ensured.bigTask.id,
    bigTaskTitle: ensured.bigTask.title,
    subtaskId: enqueued.subtask.id,
    subtaskSeq: enqueued.subtask.seq,
    stagingCardId: null,
    reason: resolution.reason,
    decisionMode: 'rule_fallback',
    deliveredInMain,
    mikuNotified: false,
    mikuSessionId: null
  }
}

export async function dispatchToMiku(
  runtime: OrcaRuntimeService | undefined,
  input: DispatchToMikuInput
): Promise<MikuDispatchResult> {
  return executeMikuDispatch(
    {
      getState: () => orchestrationBoardStore.getState(),
      replaceState: (next) => orchestrationBoardStore.replaceState(next),
      sendToMikuBot: buildMikuBotSender(runtime),
      sendToExistingSession: (req) => sendPromptToStructuredSession(runtime, req),
      emitLaunchSubtask: broadcastLaunchSubtask,
      mikuRoutesDir: boardMikuRoutesDir(),
      runStrongTriage: runStrongSingleShotTriage,
      runtime
    },
    input
  )
}
