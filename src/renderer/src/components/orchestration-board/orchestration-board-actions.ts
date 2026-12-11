import { toast } from 'sonner'
import { DEFAULT_ENGINE } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import {
  completeSubtaskAndPromoteNext,
  enqueueSubtaskInBigTask,
  triggerUrgentParallelSlot
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type {
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { launchNativeSubtaskSession } from './orchestration-board-launcher'

export type BoardActionContext = {
  getState: () => OrchestrationBoardState
  commit: (next: OrchestrationBoardState) => Promise<OrchestrationBoardState>
  mutate: (
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ) => Promise<OrchestrationBoardState>
}

export async function createRequirementAction(
  ctx: BoardActionContext,
  input: { name?: string; rawContext?: string }
): Promise<void> {
  const now = Date.now()
  const seeded = input.rawContext?.trim()
    ? await window.api.orchestrationBoard.deriveRequirementSeed(input.rawContext.trim())
    : null
  const reqName = input.name?.trim() || seeded?.requirementName || '新需求'
  const reqId = `req-${now.toString(36)}`
  const btId = `bt-${now.toString(36)}`
  const newReq: RequirementItem = {
    id: reqId,
    name: reqName.slice(0, 14),
    worktreeId: null,
    worktreePath: null,
    repoName: null,
    branch: null,
    assignedBotId: null,
    constraints: [],
    autoNamingPending: !input.name?.trim() && !input.rawContext?.trim(),
    lastActiveAt: now,
    createdAt: now
  }
  const newBt: BigTaskItem = {
    id: btId,
    requirementId: reqId,
    title: seeded?.bigTaskTitle || '方案与开发',
    topology: 'dag',
    defaultEngine: DEFAULT_ENGINE,
    slots: [
      {
        id: `slot-${now.toString(36)}`,
        label: '主对话 #1',
        kind: 'persistent',
        busySubtaskId: null,
        sessionId: null,
        tabId: null,
        engine: DEFAULT_ENGINE,
        lastUsedAt: now
      }
    ],
    pinnedFacts: [],
    order: 0,
    createdAt: now,
    updatedAt: now
  }
  await ctx.mutate((prev) => {
    let next: OrchestrationBoardState = {
      ...prev,
      activeRequirementId: reqId,
      requirements: [newReq, ...prev.requirements],
      bigTasks: [...prev.bigTasks, newBt]
    }
    if (seeded?.subtaskTitle) {
      next = enqueueSubtaskInBigTask(next, {
        bigTaskId: btId,
        title: seeded.subtaskTitle,
        notes: input.rawContext?.trim() ?? '',
        now
      }).state
    }
    return next
  })
  toast.success(`已创建需求「${newReq.name}」`)
}

async function bindLaunchedSession(
  ctx: BoardActionContext,
  bigTaskId: string,
  slotId: string,
  subtaskId: string,
  launched: { tabId: string | null; sessionId: string | null }
): Promise<void> {
  if (!launched.tabId && !launched.sessionId) {
    return
  }
  await ctx.mutate((prev) => ({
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
              run.id === sub.activeRunId
                ? { ...run, tabId: launched.tabId, sessionId: launched.sessionId }
                : run
            )
          }
    )
  }))
}

export async function intakeIntoBigTaskAction(
  ctx: BoardActionContext,
  input: {
    bigTaskId: string
    title: string
    notes?: string
    engine?: EngineSelection
    attachments?: RichAttachment[]
    feishuOrigin?: SubtaskItem['feishuOrigin']
    stagingCardId?: string
  }
): Promise<void> {
  const { state: next, subtask, reusedSlot } = enqueueSubtaskInBigTask(ctx.getState(), input)
  const cleaned = input.stagingCardId
    ? { ...next, stagingCards: next.stagingCards.filter((c) => c.id !== input.stagingCardId) }
    : next
  const saved = await ctx.commit(cleaned)
  if (reusedSlot) {
    const bt = saved.bigTasks.find((b) => b.id === input.bigTaskId)
    const req = saved.requirements.find((r) => r.id === subtask.requirementId) ?? null
    if (bt && !reusedSlot.sessionId && req?.worktreeId) {
      const launched = await launchNativeSubtaskSession({
        state: saved,
        requirement: req,
        bigTask: bt,
        subtask,
        engine: subtask.engine
      })
      await bindLaunchedSession(ctx, bt.id, reusedSlot.id, subtask.id, launched)
    }
    toast.success(`#${subtask.seq} 已自动复用 ${reusedSlot.label} 执行`)
  } else {
    toast.info(`#${subtask.seq} 已进入等待队列（排队 #${subtask.queueOrder}）`)
  }
}

export async function triggerUrgentAction(
  ctx: BoardActionContext,
  input: {
    subtaskId: string
    engine: EngineSelection
    note?: string
    attachments?: RichAttachment[]
  }
): Promise<void> {
  const { state: next, tempSlot } = triggerUrgentParallelSlot(ctx.getState(), input)
  const saved = await ctx.commit(next)
  const sub = saved.subtasks.find((s) => s.id === input.subtaskId)
  const bt = sub ? saved.bigTasks.find((b) => b.id === sub.bigTaskId) : undefined
  const req = sub ? (saved.requirements.find((r) => r.id === sub.requirementId) ?? null) : null
  if (sub && bt && req?.worktreeId) {
    const launched = await launchNativeSubtaskSession({
      state: saved,
      requirement: req,
      bigTask: bt,
      subtask: sub,
      engine: input.engine,
      extraNote: input.note
    })
    await bindLaunchedSession(ctx, bt.id, tempSlot.id, sub.id, launched)
  }
  toast.success(`已为任务开启 ${tempSlot.label} 并行执行`)
}

export async function completeSubtaskAction(
  ctx: BoardActionContext,
  subtaskId: string,
  summary?: string
): Promise<void> {
  const result = completeSubtaskAndPromoteNext(ctx.getState(), subtaskId, summary)
  await ctx.commit(result.state)
  if (result.promotedSubtaskId) {
    const nextTask = result.state.subtasks.find((s) => s.id === result.promotedSubtaskId)
    toast.success(`已完成并自动拉起下一任务 #${nextTask?.seq ?? ''}`)
  } else {
    toast.success('任务已完成，热槽位已释放')
  }
}

export async function updateSubtaskDetailsAction(
  ctx: BoardActionContext,
  subtaskId: string,
  patch: { title?: string; notes?: string; engine?: EngineSelection; handoffNote?: string }
): Promise<void> {
  const current = ctx.getState()
  const existing = current.subtasks.find((item) => item.id === subtaskId)
  if (!existing) {
    return
  }
  const agentChanged = Boolean(patch.engine && patch.engine.agent !== existing.engine.agent)
  let handoffAnchor: string | undefined
  if (agentChanged && patch.engine && existing.status !== 'waiting') {
    const req = current.requirements.find((r) => r.id === existing.requirementId)
    if (req) {
      const handoff = await window.api.orchestrationBoard.writeHandoff({
        requirement: req,
        subtask: existing,
        fromAgent: existing.engine.agent,
        toAgent: patch.engine.agent,
        toModel: patch.engine.model,
        toEffort: patch.engine.effort,
        userNote: patch.handoffNote
      })
      handoffAnchor = handoff.anchor
      toast.success(handoff.summaryLine)
    }
  }
  const now = Date.now()
  await ctx.mutate((prev) => ({
    ...prev,
    subtasks: prev.subtasks.map((item) => {
      if (item.id !== subtaskId) {
        return item
      }
      const nextEngine = patch.engine ?? item.engine
      const runs =
        agentChanged && item.status !== 'waiting'
          ? [
              ...item.runs.map((r) =>
                r.id === item.activeRunId && !r.endedAt ? { ...r, endedAt: now } : r
              ),
              {
                id: `run-${now.toString(36)}`,
                engine: nextEngine,
                triggerKind: 'handoff' as const,
                sessionId: null,
                tabId: null,
                startedAt: now,
                endedAt: null,
                summary: `Basic Memory L2 跨 Agent 交接 (${existing.engine.agent} -> ${nextEngine.agent})`,
                handoffAnchor
              }
            ]
          : item.runs
      return {
        ...item,
        title: patch.title !== undefined ? patch.title.trim() || item.title : item.title,
        notes: patch.notes !== undefined ? patch.notes : item.notes,
        engine: nextEngine,
        runs,
        activeRunId: runs.at(-1)?.id ?? item.activeRunId,
        updatedAt: now
      }
    })
  }))
}
