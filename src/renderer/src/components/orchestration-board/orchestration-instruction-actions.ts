import { toast } from 'sonner'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  advanceInstruction,
  forkInstruction,
  queueInstruction
} from '../../../../shared/orchestration-board/orchestration-instructions'
import {
  enqueueSubtaskInBigTask,
  triggerUrgentParallelSlot
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type {
  EngineSelection,
  OrchestrationBoardState,
  RichAttachment
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext, intakeIntoBigTaskAction } from './orchestration-board-actions'
import { dispatchPromptForRunningSubtask } from './orchestration-board-dispatch-actions'

export async function queueInstructionAction(
  ctx: BoardActionContext,
  ownerId: string,
  input: Parameters<typeof intakeIntoBigTaskAction>[1],
  dispatchedRunIds?: Set<string>
): Promise<void> {
  const id = input.stagingCardId ?? createNonSecureContextUuid()
  const text = input.notes?.trim() || input.title.trim()
  if (!text && !input.attachments?.length) {
    toast.error('请填写接力指令或添加附件')
    return
  }
  const next = await ctx.mutate((prev) => {
    if (!prev.subtasks.some((sub) => sub.id === ownerId && sub.bigTaskId === input.bigTaskId)) {
      return prev
    }
    if (input.stagingCardId && !prev.stagingCards.some((card) => card.id === input.stagingCardId)) {
      return prev
    }
    const queued = queueInstruction(prev, ownerId, {
      id,
      title: input.title.trim() || '补充附件',
      text,
      attachments: input.attachments ?? [],
      feishuOrigin: input.feishuOrigin ?? null,
      createdAt: Date.now()
    })
    if (queued === prev) {
      return prev
    }
    const updated = !input.stagingCardId
      ? queued
      : {
          ...queued,
          stagingCards: queued.stagingCards.filter((card) => card.id !== input.stagingCardId)
        }
    const task = updated.subtasks.find((sub) => sub.id === ownerId)
    return updated.autoAdvanceQueue !== false &&
      task?.status === 'reviewing' &&
      task.pendingInstructions?.[0]?.id === id &&
      task.runs.some((r) => r.id === task.activeRunId && r.resultPreview)
      ? advanceInstruction(updated, ownerId, Date.now()).state
      : updated
  })
  const owner = next.subtasks.find((sub) => sub.id === ownerId)
  const active = owner?.runs.find((run) => run.id === owner.activeRunId)
  if (
    active?.instruction?.id === id &&
    active.awaitingDispatch &&
    ctx.getState().subtasks.some((sub) => sub.id === ownerId && sub.activeRunId === active.id)
  ) {
    await dispatchPromptForRunningSubtask(ctx, ownerId, { dispatchedRunIds })
  } else if (owner?.pendingInstructions?.some((entry) => entry.id === id)) {
    toast.success(`已加入 #${owner.seq} 的接力队列`)
  } else {
    toast.error('原任务已结束或待办已变更，未加入接力队列')
  }
}

export async function triggerUrgentAction(
  ctx: BoardActionContext,
  input: {
    subtaskId: string
    instructionId?: string
    engine: EngineSelection
    note?: string
    attachments?: RichAttachment[]
  },
  dispatchedRunIds?: Set<string>
): Promise<void> {
  const current = ctx.getState()
  const source = current.subtasks.find((sub) => sub.id === input.subtaskId)
  if (!source) {
    return
  }
  let next: OrchestrationBoardState
  let targetId = source.id
  if (input.instructionId) {
    const fork = forkInstruction(current, source.id, input.instructionId, input)
    if (!fork) {
      toast.info('这条指令已开始执行或已移出队列')
      return
    }
    next = fork.state
    targetId = fork.subtask.id
  } else if (source.status === 'waiting') {
    next = triggerUrgentParallelSlot(current, input).state
  } else {
    if (!input.note?.trim() && !input.attachments?.length) {
      toast.info('请填写需要独立执行的内容，避免重复执行原任务')
      return
    }
    const fork = enqueueSubtaskInBigTask(current, {
      bigTaskId: source.bigTaskId,
      title: input.note?.trim().split('\n')[0]?.slice(0, 32) || `来自 #${source.seq} 的并行任务`,
      notes: `来自 #${source.seq}「${source.title}」的并行任务。\n${input.note ?? ''}`,
      engine: input.engine,
      attachments: input.attachments
    })
    targetId = fork.subtask.id
    next = fork.state
  }
  await ctx.commit(next)
  const mode = await dispatchPromptForRunningSubtask(ctx, targetId, { dispatchedRunIds })
  if (mode !== 'failed' && mode !== 'skipped') {
    toast.success(`已独立投递 #${next.subtasks.find((sub) => sub.id === targetId)?.seq}`)
  }
}
