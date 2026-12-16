import { toast } from 'sonner'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  EngineSelection,
  FeishuMessageOrigin,
  MikuDispatchResult,
  OrchestrationAgentId,
  RichAttachment,
  StagingCard,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { extractSessionIdFromCard } from '../../../../shared/orchestration-board/orchestration-session-projection'
import { repairSessionTab } from '../../../../shared/orchestration-board/orchestration-session-identity'
import { normalizeQueueOrders } from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import { releaseSlotForAttention } from '../../../../shared/orchestration-board/orchestration-turn-outcome'
import type { BoardActionContext } from './orchestration-board-actions'
import { showMikuDispatchFeedbackToast } from './orchestration-board-dispatch-toast'
import { deliverSubtaskPromptToSlot } from './orchestration-board-launcher'

export async function bindLaunchedSession(
  ctx: BoardActionContext,
  bigTaskId: string,
  slotId: string,
  subtaskId: string,
  runId: string | null,
  launched: { tabId: string | null; sessionId: string | null }
): Promise<void> {
  if (!launched.tabId && !launched.sessionId) {
    return
  }
  await ctx.mutate((prev) => {
    if (
      !runId ||
      !prev.subtasks.some(
        (s) =>
          s.id === subtaskId &&
          s.activeRunId === runId &&
          s.status === 'running' &&
          s.slotId === slotId
      ) ||
      !prev.bigTasks
        .find((bt) => bt.id === bigTaskId)
        ?.slots.some((s) => s.id === slotId && s.busySubtaskId === subtaskId)
    ) {
      return prev
    }
    return {
      ...prev,
      bigTasks: prev.bigTasks.map((bt) =>
        bt.id !== bigTaskId
          ? bt
          : {
              ...bt,
              slots: bt.slots.map((s) =>
                s.id === slotId ? { ...s, tabId: launched.tabId, sessionId: launched.sessionId } : s
              )
            }
      ),
      subtasks: prev.subtasks.map((sub) =>
        sub.id !== subtaskId
          ? sub
          : {
              ...sub,
              runs: sub.runs.map((run) =>
                run.id === runId
                  ? {
                      ...run,
                      tabId: launched.tabId,
                      sessionId: launched.sessionId,
                      awaitingDispatch: false
                    }
                  : run
              )
            }
      )
    }
  })
}

export async function dispatchPromptForRunningSubtask(
  ctx: BoardActionContext,
  subtaskId: string,
  options?: { extraNote?: string; dispatchedRunIds?: Set<string> }
): Promise<'reused' | 'cold' | 'cold_fallback' | 'failed' | 'skipped'> {
  const state = ctx.getState()
  const subtask = state.subtasks.find((s) => s.id === subtaskId)
  if (!subtask || subtask.status !== 'running') {
    return 'skipped'
  }
  const runId = subtask.activeRunId
  if (runId && options?.dispatchedRunIds) {
    if (options.dispatchedRunIds.has(runId)) {
      return 'skipped'
    }
    options.dispatchedRunIds.add(runId)
  }
  const bt = state.bigTasks.find((b) => b.id === subtask.bigTaskId)
  const req = state.requirements.find((r) => r.id === subtask.requirementId) ?? null
  const slot = bt?.slots.find((s) => s.id === subtask.slotId) ?? null
  const delivered =
    bt && slot && req?.worktreeId && slot.busySubtaskId === subtask.id
      ? await deliverSubtaskPromptToSlot({
          state,
          requirement: req,
          bigTask: bt,
          subtask,
          slot,
          engine: subtask.engine,
          extraNote: options?.extraNote
        }).catch(() => null)
      : null
  if (bt && slot && delivered && (delivered.tabId || delivered.sessionId)) {
    await bindLaunchedSession(ctx, bt.id, slot.id, subtask.id, runId, delivered)
    return delivered.mode
  }
  const now = Date.now()
  await ctx.mutate((prev) => {
    const currentSub = prev.subtasks.find((s) => s.id === subtask.id)
    const currentBt = prev.bigTasks.find((b) => b.id === subtask.bigTaskId)
    const currentSlot =
      currentBt?.slots.find((s) => s.id === slot?.id && s.busySubtaskId === subtask.id) ?? null
    if (!currentSub || currentSub.activeRunId !== runId || currentSub.status !== 'running') {
      return prev
    }
    const released = releaseSlotForAttention(
      prev,
      currentSub,
      currentSlot,
      null,
      'blocked',
      req?.worktreeId
        ? '未确认指令送达，接力已暂停。请核对原会话后再重试。'
        : '未绑定工作区，无法投递指令。',
      now
    )
    return currentSlot ? repairSessionTab(released, currentSub, null) : released
  })
  toast.error(`#${subtask.seq} 未确认指令送达，请核对原会话`)
  return 'failed'
}

function resolveAdoptedEngine(
  agentType: string,
  fallback: EngineSelection,
  catalog: readonly { id: OrchestrationAgentId; models: { id: string; defaultEffort: string }[] }[]
): EngineSelection {
  const normalized = agentType.trim().toLowerCase()
  if (normalized === fallback.agent) {
    return fallback
  }
  const matched = catalog.find((item) => item.id === normalized)
  if (!matched) {
    return fallback
  }
  return {
    agent: matched.id,
    model: matched.models[0]?.id ?? '',
    effort: matched.models[0]?.defaultEffort ?? ''
  }
}

export async function adoptUnlinkedCardAction(
  ctx: BoardActionContext,
  card: DashboardCard,
  bigTaskId: string
): Promise<void> {
  const sessionId = extractSessionIdFromCard(card)
  const now = Date.now()
  await ctx.mutate((prev) => {
    const bt = prev.bigTasks.find((item) => item.id === bigTaskId)
    if (!bt) {
      return prev
    }
    const seq = prev.nextSeq
    const subtaskId = `st-${now.toString(36)}-${seq}`
    const runId = `run-${now.toString(36)}-${seq}`
    const engine = resolveAdoptedEngine(card.agentType, bt.defaultEngine, prev.agentCatalog)
    const idleSlot = bt.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId)
    const isWorking = card.dotState === 'working'
    const status = isWorking
      ? ('running' as const)
      : card.bucket === 'attention' || card.dotState === 'waiting'
        ? ('awaiting_reply' as const)
        : card.dotState === 'blocked'
          ? ('blocked' as const)
          : ('reviewing' as const)
    const adoptedSlotId = isWorking && idleSlot ? idleSlot.id : null
    const newSubtask: SubtaskItem = {
      id: subtaskId,
      seq,
      requirementId: bt.requirementId,
      bigTaskId: bt.id,
      title: (card.conversationName || card.task || '活跃会话').trim().slice(0, 28),
      status,
      engine,
      slotId: adoptedSlotId,
      queueOrder: 0,
      runs: [
        {
          id: runId,
          engine,
          triggerKind: 'reopen',
          sessionId,
          tabId: card.tabId,
          startedAt: card.startedAt || now,
          endedAt: isWorking ? null : (card.finishedAt ?? now),
          summary: `收编现有会话 (${card.worktreeName})`
        }
      ],
      activeRunId: runId,
      externalWaitId: null,
      diffStat: null,
      question: card.askSummary ? { kind: 'clarify', prompt: card.askSummary } : null,
      replyDraft: null,
      feishuOrigin: null,
      attachments: [],
      notes: `收编自 Orca 活跃会话 (${card.repoName} / ${card.worktreeName})`,
      createdAt: now,
      updatedAt: now
    }
    const nextBigTasks = prev.bigTasks.map((item) =>
      item.id !== bt.id
        ? item
        : {
            ...item,
            updatedAt: now,
            slots: item.slots.map((slot) =>
              idleSlot && slot.id === idleSlot.id
                ? {
                    ...slot,
                    busySubtaskId: adoptedSlotId ? subtaskId : slot.busySubtaskId,
                    sessionId: slot.sessionId ?? sessionId,
                    tabId: slot.tabId ?? card.tabId,
                    lastUsedAt: now
                  }
                : slot
            )
          }
    )
    return {
      ...prev,
      nextSeq: seq + 1,
      bigTasks: nextBigTasks,
      subtasks: normalizeQueueOrders([...prev.subtasks, newSubtask], bt.id)
    }
  })
  toast.success(`已收编会话「${(card.conversationName || card.task || '活跃会话').slice(0, 20)}」`)
}

export async function dispatchToMikuAction(
  ctx: BoardActionContext,
  input: {
    text: string
    title?: string
    attachments?: RichAttachment[]
    source?: StagingCard['source']
    feishuOrigin?: FeishuMessageOrigin | null
    stagingCardId?: string | null
    preferredRequirementId?: string | null
  },
  dispatchedRunIds?: Set<string>
): Promise<MikuDispatchResult> {
  const result = await window.api.orchestrationBoard.dispatchToMiku({
    ...input,
    emitLaunchEvent: false
  })
  const latest = await window.api.orchestrationBoard.getState()
  ctx.applyLocalState(latest)
  const isRunningOutcome =
    result.outcome === 'enqueued_running' ||
    result.outcome === 'appended_running' ||
    result.outcome === 'ephemeral_running'
  if (isRunningOutcome && result.subtaskId) {
    const subtask = latest.subtasks.find((s) => s.id === result.subtaskId)
    if (result.deliveredInMain) {
      if (subtask?.activeRunId) {
        dispatchedRunIds?.add(subtask.activeRunId)
      }
    } else {
      const mode = await dispatchPromptForRunningSubtask(ctx, result.subtaskId, {
        extraNote: result.outcome === 'appended_running' ? input.text : undefined,
        dispatchedRunIds
      })
      if (mode === 'failed' || mode === 'skipped') {
        return result
      }
    }
  }

  showMikuDispatchFeedbackToast({
    ctx,
    result,
    input,
    onDispatchNewSubtask: async (subtaskId) => {
      await dispatchPromptForRunningSubtask(ctx, subtaskId, { dispatchedRunIds })
    }
  })
  return result
}
