import { toast } from 'sonner'
import { DEFAULT_ENGINE } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import { queueInstructionAction } from './orchestration-instruction-actions'
export { triggerUrgentAction } from './orchestration-instruction-actions'
import { releaseSlotForAttention } from '../../../../shared/orchestration-board/orchestration-turn-outcome'
import {
  completeSubtaskAndPromoteNext,
  enqueueSubtaskInBigTask
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type {
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  StagingCard,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  bindLaunchedSession,
  dispatchPromptForRunningSubtask
} from './orchestration-board-dispatch-actions'
import { scheduleSubtaskTetoDistill } from './orchestration-board-bigtask-actions'
import { launchNativeSubtaskSession } from './orchestration-board-launcher'

export type BoardActionContext = {
  getState: () => OrchestrationBoardState
  applyLocalState: (next: OrchestrationBoardState) => void
  commit: (next: OrchestrationBoardState) => Promise<OrchestrationBoardState>
  mutate: (
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ) => Promise<OrchestrationBoardState>
}

export async function createRequirementAction(
  ctx: BoardActionContext,
  input: { name?: string; rawContext?: string; stagingCard?: StagingCard }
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
    if (input.stagingCard && !prev.stagingCards.some((card) => card.id === input.stagingCard?.id)) {
      return prev
    }
    let next: OrchestrationBoardState = {
      ...prev,
      activeRequirementId: reqId,
      requirements: [newReq, ...prev.requirements],
      bigTasks: [...prev.bigTasks, newBt]
    }
    if (seeded?.subtaskTitle) {
      const seed = enqueueSubtaskInBigTask(next, {
        bigTaskId: btId,
        title: seeded.subtaskTitle,
        attachments: input.stagingCard?.attachments,
        feishuOrigin: input.stagingCard?.feishuOrigin,
        notes: seeded.summary
          ? `[GUMI 装配摘要] ${seeded.summary}\n\n${input.rawContext?.trim() ?? ''}`.trim()
          : (input.rawContext?.trim() ?? ''),
        now
      })
      next = releaseSlotForAttention(
        seed.state,
        seed.subtask,
        seed.reusedSlot,
        null,
        'blocked',
        '新需求尚未绑定工作区，请先关联工作区再启动。',
        now
      )
      if (input.stagingCard) {
        next = {
          ...next,
          stagingCards: next.stagingCards.filter((card) => card.id !== input.stagingCard?.id)
        }
      }
    }
    return next
  })
  toast.success(
    seeded?.assembledBy === 'gumi'
      ? `GUMI 已装配并创建需求「${newReq.name}」`
      : `已创建需求「${newReq.name}」`
  )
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
    blockedBySubtaskId?: string | null
  },
  dispatchedRunIds?: Set<string>
): Promise<void> {
  if (input.blockedBySubtaskId) {
    return queueInstructionAction(ctx, input.blockedBySubtaskId, input, dispatchedRunIds)
  }
  const assembled = await window.api.orchestrationBoard
    .assembleSubtask({
      bigTaskId: input.bigTaskId,
      rawTitle: input.title,
      rawNotes: input.notes ?? ''
    })
    .catch(() => null)
  const effectiveInput =
    assembled && assembled.assembledBy === 'gumi'
      ? { ...input, title: assembled.title, notes: assembled.notes }
      : input
  const current = ctx.getState()
  if (
    input.stagingCardId &&
    !current.stagingCards.some((card) => card.id === input.stagingCardId)
  ) {
    toast.info('待办已被处理')
    return
  }
  const { state: next, subtask } = enqueueSubtaskInBigTask(current, effectiveInput)
  const cleaned = input.stagingCardId
    ? { ...next, stagingCards: next.stagingCards.filter((c) => c.id !== input.stagingCardId) }
    : next
  await ctx.commit(cleaned)
  const gumiTag = assembled?.assembledBy === 'gumi' ? '（GUMI 已装配）' : ''
  const mode = await dispatchPromptForRunningSubtask(ctx, subtask.id, { dispatchedRunIds })
  if (mode !== 'failed' && mode !== 'skipped') {
    toast.success(`#${subtask.seq} 已投递至原生会话${gumiTag}`)
  }
}

export async function completeSubtaskAction(
  ctx: BoardActionContext,
  subtaskId: string,
  summary?: string,
  dispatchedRunIds?: Set<string>
): Promise<void> {
  const before = ctx.getState()
  const completedSubtask = before.subtasks.find((s) => s.id === subtaskId)
  const result = completeSubtaskAndPromoteNext(before, subtaskId, summary)
  if (result.state === before) {
    toast.info('仍有接力指令，请先处理当前回合或外部等待')
    return
  }
  await ctx.commit(result.state)
  if (result.promotedSubtaskId === subtaskId) {
    await dispatchPromptForRunningSubtask(ctx, subtaskId, { dispatchedRunIds })
    return
  }
  if (completedSubtask) {
    scheduleSubtaskTetoDistill({
      kind: 'complete_subtask',
      stateBefore: before,
      subtask: completedSubtask,
      userNote: summary
    })
  }
  if (result.promotedSubtaskId) {
    const nextTask = result.state.subtasks.find((s) => s.id === result.promotedSubtaskId)
    const mode = await dispatchPromptForRunningSubtask(ctx, result.promotedSubtaskId, {
      dispatchedRunIds
    })
    if (mode !== 'failed' && mode !== 'skipped') {
      toast.success(`已完成，下一任务 #${nextTask?.seq ?? ''} 已投递`)
    }
  } else {
    toast.success('任务已完成，已请求 Teto 整理记录')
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
  const updated = await ctx.mutate((prev) => ({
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
  if (agentChanged && patch.engine && existing.status === 'running') {
    const sub = updated.subtasks.find((s) => s.id === subtaskId)
    const bt = sub ? updated.bigTasks.find((b) => b.id === sub.bigTaskId) : undefined
    const req = sub ? (updated.requirements.find((r) => r.id === sub.requirementId) ?? null) : null
    if (sub && bt && req?.worktreeId) {
      const launched = await launchNativeSubtaskSession({
        state: updated,
        requirement: req,
        bigTask: bt,
        subtask: sub,
        engine: patch.engine,
        handoffAnchor,
        extraNote: patch.handoffNote
      })
      if (sub.slotId) {
        await bindLaunchedSession(ctx, bt.id, sub.slotId, sub.id, sub.activeRunId, launched)
      }
    }
  }
}
