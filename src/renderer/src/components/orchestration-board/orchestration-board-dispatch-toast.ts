import { toast } from 'sonner'
import type {
  MikuDispatchResult,
  RichAttachment
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { forkInstruction } from '../../../../shared/orchestration-board/orchestration-instructions'
import { mergeSubtasksWithArchive } from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type { BoardActionContext } from './orchestration-board-actions'

export function showMikuDispatchFeedbackToast(args: {
  ctx: BoardActionContext
  result: MikuDispatchResult
  input: { text: string; title?: string; attachments?: RichAttachment[] }
  onDispatchNewSubtask: (subtaskId: string) => Promise<void>
}): void {
  const { ctx, result, onDispatchNewSubtask } = args
  if (
    (result.outcome === 'appended_running' || result.outcome === 'appended_waiting') &&
    result.subtaskId
  ) {
    const targetId = result.subtaskId
    const msg =
      result.outcome === 'appended_waiting'
        ? `已加入 #${result.subtaskSeq} 的接力队列`
        : `已归入 #${result.subtaskSeq}（${result.reason}）`
    const instructionId = result.pendingInstructionId
    if (result.canSplitAsNew && result.outcome === 'appended_waiting' && instructionId) {
      toast.success(msg, {
        duration: 10_000,
        action: {
          label: '拆为新卡',
          onClick: () => {
            void (async () => {
              const split = forkInstruction(ctx.getState(), targetId, instructionId, {})
              if (!split) {
                toast.info('这条指令已开始执行或已移出队列')
                return
              }
              await ctx.commit(split.state)
              await onDispatchNewSubtask(split.subtask.id)
              toast.success(`已拆出独立任务 #${split.subtask.seq}`)
            })()
          }
        }
      })
      return
    }
    toast.success(msg)
    return
  }

  if (result.outcome === 'ephemeral_running') {
    toast.success(`已按临时问答派发至 #${result.subtaskSeq}（回答后自动收口，不占待验收）`)
    return
  }

  if (result.outcome === 'enqueued_running' || result.outcome === 'enqueued_waiting') {
    const createdId = result.subtaskId
    const mergeId = result.suggestedMergeSubtaskId
    const mergeSeq = result.suggestedMergeSubtaskSeq
    const suffix =
      result.outcome === 'enqueued_waiting'
        ? '排队中'
        : result.deliveredInMain
          ? '已投递到原会话'
          : '已投递'
    const prefix = result.createdBigTask ? '已新建大任务并路由至' : '已路由至'
    const label = `${prefix}「${result.requirementName}」·「${result.bigTaskTitle}」（#${result.subtaskSeq} ${suffix}）`
    if (createdId && mergeId && mergeSeq) {
      toast.success(label, {
        duration: 10_000,
        action: {
          label: `并入 #${mergeSeq}`,
          onClick: () =>
            void ctx
              .mutate((prev) =>
                mergeSubtasksWithArchive(prev, {
                  sourceId: createdId,
                  targetId: mergeId,
                  reason: '用户一键纠偏合并'
                })
              )
              .then(() => toast.success(`已将 #${result.subtaskSeq} 合并进 #${mergeSeq}`))
        }
      })
      return
    }
    ;(result.outcome === 'enqueued_waiting' ? toast.info : toast.success)(label)
    return
  }

  if (result.mikuNotified) {
    toast.info(result.reason || '已交由调度机器人识别并分配')
  } else {
    toast.warning(`未命中明确需求，已保留在待办箱（${result.mikuError ?? '请检查调度机器人配置'}）`)
  }
}
