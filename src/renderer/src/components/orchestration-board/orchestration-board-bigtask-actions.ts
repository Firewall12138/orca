import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import { DEFAULT_ENGINE } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import { mergeBigTasksWithArchive } from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import { latestSessionIdentity } from '../../../../shared/orchestration-board/orchestration-session-ownership'
import type {
  BigTaskItem,
  BigTaskTopology,
  EngineSelection,
  OrchestrationBoardState,
  RichAttachment,
  SessionSlot,
  SubtaskItem,
  TetoDistillKind
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext } from './orchestration-board-actions'
import { focusNativeSubtaskSession } from './orchestration-board-launcher'

export async function createBigTaskAction(
  ctx: BoardActionContext,
  requirementId: string,
  title: string,
  engine?: EngineSelection
): Promise<void> {
  const now = Date.now()
  const chosen = engine ?? DEFAULT_ENGINE
  await ctx.mutate((prev) => {
    const order = prev.bigTasks.filter((bt) => bt.requirementId === requirementId).length
    const bt: BigTaskItem = {
      id: `bt-${now.toString(36)}-${order}`,
      requirementId,
      title: title.trim().slice(0, 80) || '新大任务',
      topology: 'dag',
      defaultEngine: chosen,
      slots: [
        {
          id: `slot-${now.toString(36)}-1`,
          label: '主对话 #1',
          kind: 'persistent',
          busySubtaskId: null,
          sessionId: null,
          tabId: null,
          engine: chosen,
          lastUsedAt: now
        }
      ],
      pinnedFacts: [],
      order,
      createdAt: now,
      updatedAt: now
    }
    return { ...prev, bigTasks: [...prev.bigTasks, bt] }
  })
}

export async function mergeBigTasksAction(
  ctx: BoardActionContext,
  input: {
    sourceId: string
    targetId: string
    reason?: string
    attachments?: RichAttachment[]
  }
): Promise<OrchestrationBoardState> {
  const before = ctx.getState()
  const sourceBt = before.bigTasks.find((bt) => bt.id === input.sourceId)
  const targetBt = before.bigTasks.find((bt) => bt.id === input.targetId)
  const saved = await ctx.mutate((prev) => mergeBigTasksWithArchive(prev, input))
  if (sourceBt && targetBt) {
    void window.api.orchestrationBoard
      .tetoDistill({
        kind: 'merge_big_tasks',
        requirementId: targetBt.requirementId,
        targetBigTaskId: targetBt.id,
        sourceTitle: sourceBt.title,
        mergedFacts: sourceBt.pinnedFacts,
        userNote: input.reason
      })
      .catch(() => undefined)
  }
  return saved
}

export function scheduleSubtaskTetoDistill(input: {
  kind: Exclude<TetoDistillKind, 'merge_big_tasks'>
  stateBefore: OrchestrationBoardState
  subtask: SubtaskItem
  requirementId?: string
  targetBigTaskId?: string
  userNote?: string
}): void {
  const identity = latestSessionIdentity(input.subtask, input.stateBefore.bigTasks)
  const results = input.subtask.runs.filter((run) => run.resultPreview).slice(-3)
  const latest = results.at(-1)
  void window.api.orchestrationBoard
    .tetoDistill({
      kind: input.kind,
      requirementId: input.requirementId ?? input.subtask.requirementId,
      targetBigTaskId: input.targetBigTaskId ?? input.subtask.bigTaskId,
      sourceTitle: input.subtask.title,
      sourceSeq: input.subtask.seq,
      sourceNotes: [
        ...results
          .toReversed()
          .map(
            (run) => `${run.instruction?.title ?? '本轮交付'}：${run.resultPreview?.slice(0, 380)}`
          ),
        input.subtask.notes
      ].join('\n'),
      sessionId: latest?.id === input.subtask.activeRunId ? null : identity.sessionId,
      userNote: input.userNote
    })
    .catch(() => undefined)
}

export type BigTaskDetailsPatch = {
  title?: string
  topology?: BigTaskTopology
  defaultEngine?: EngineSelection
  pinnedFacts?: string[]
  slots?: SessionSlot[]
}

export async function updateBigTaskDetailsAction(
  ctx: BoardActionContext,
  bigTaskId: string,
  patch: BigTaskDetailsPatch
): Promise<void> {
  const now = Date.now()
  await ctx.mutate((prev) => ({
    ...prev,
    bigTasks: prev.bigTasks.map((bt) => {
      if (bt.id !== bigTaskId) {
        return bt
      }
      return {
        ...bt,
        title: patch.title !== undefined ? patch.title.trim().slice(0, 80) || bt.title : bt.title,
        topology: patch.topology ?? bt.topology,
        defaultEngine: patch.defaultEngine ?? bt.defaultEngine,
        pinnedFacts: patch.pinnedFacts ?? bt.pinnedFacts,
        slots: patch.slots ?? bt.slots,
        updatedAt: now
      }
    })
  }))
}

export function openBigTaskSlotSession(input: {
  state: OrchestrationBoardState
  bigTask: BigTaskItem
  slot: SessionSlot
  snapshot: DashboardSnapshot
  onAfterReveal?: () => void
}): void {
  const req = input.state.requirements.find((r) => r.id === input.bigTask.requirementId) ?? null
  const busySubtask = input.slot.busySubtaskId
    ? input.state.subtasks.find((s) => s.id === input.slot.busySubtaskId)
    : undefined
  const latestRun = busySubtask
    ? (busySubtask.runs.find((r) => r.id === busySubtask.activeRunId) ?? busySubtask.runs.at(-1))
    : undefined
  focusNativeSubtaskSession({
    worktreeId: req?.worktreeId ?? null,
    tabId: input.slot.tabId ?? latestRun?.tabId ?? null,
    sessionId: input.slot.sessionId ?? latestRun?.sessionId ?? null,
    snapshot: input.snapshot,
    onAfterReveal: input.onAfterReveal
  })
}

export function openBoardSubtaskSession(input: {
  state: OrchestrationBoardState
  subtask: SubtaskItem
  snapshot: DashboardSnapshot
  onAfterReveal?: () => void
}): void {
  const req = input.state.requirements.find((r) => r.id === input.subtask.requirementId) ?? null
  const latestRun =
    input.subtask.runs.find((r) => r.id === input.subtask.activeRunId) ?? input.subtask.runs.at(-1)
  const slot = input.state.bigTasks
    .find((b) => b.id === input.subtask.bigTaskId)
    ?.slots.find((s) => s.id === input.subtask.slotId)
  focusNativeSubtaskSession({
    worktreeId: req?.worktreeId ?? null,
    tabId: latestRun?.tabId ?? slot?.tabId ?? null,
    sessionId: latestRun?.sessionId ?? slot?.sessionId ?? null,
    snapshot: input.snapshot,
    onAfterReveal: input.onAfterReveal
  })
}
