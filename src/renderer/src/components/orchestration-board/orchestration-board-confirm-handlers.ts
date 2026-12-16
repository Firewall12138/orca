import { toast } from 'sonner'
import { removeNativeQueuedMessage } from '@/lib/agent-session/board-relay-bridge'
import type {
  BigTaskItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  attachSubtaskToChain,
  relayTargets
} from '../../../../shared/orchestration-board/orchestration-subtask-chain'
import type { RichConfirmRequest } from './RichConfirmDialog'
import { buildStagingDragConfirmHandlers } from './orchestration-board-staging-confirm-handlers'
import type { useOrchestrationBoardController } from './use-orchestration-board-controller'

type Controller = ReturnType<typeof useOrchestrationBoardController>

export function buildBoardDragConfirmHandlers(
  ctrl: Controller,
  setConfirm: (req: RichConfirmRequest | null) => void
) {
  const { state } = ctrl

  return {
    ...buildStagingDragConfirmHandlers(ctrl, setConfirm),
    requestQuickAddSubtask: (bigTask: BigTaskItem) =>
      setConfirm({
        mode: 'intake_big_task',
        title: `向「${bigTask.title}」添加小任务`,
        description: '接力会等当前回合结束后在原会话继续，独立并行会新建小任务。',
        runningSubtasks: relayTargets(state.subtasks, bigTask.id),
        confirmLabel: '新建并执行',
        showEnginePicker: true,
        defaultEngine: bigTask.defaultEngine,
        onConfirm: async ({ note, attachments, engine, relayTargetId }) => {
          const title = (note.split('\n')[0] || '新小任务').trim().slice(0, 28)
          await ctrl.intakeIntoBigTask({
            bigTaskId: bigTask.id,
            blockedBySubtaskId: relayTargetId,
            title,
            notes: note,
            attachments,
            engine
          })
        }
      }),

    requestQueueAfterSubtask: (anchor: SubtaskItem) =>
      setConfirm({
        mode: 'intake_big_task',
        title: `给 #${anchor.seq} 添加接力指令`,
        description: `指令排在「${anchor.title}」的队尾，优先在原会话继续。停止、失败或待回复时暂停，加急时才拆成独立任务。`,
        confirmLabel: '加入队列',
        onConfirm: async ({ note, attachments }) => {
          const title = (note.trim().split('\n')[0] || attachments[0]?.name || '').slice(0, 40)
          await ctrl.intakeIntoBigTask({
            bigTaskId: anchor.bigTaskId,
            title,
            notes: note,
            attachments,
            blockedBySubtaskId: anchor.id
          })
        }
      }),

    requestUrgentSubtask: (subtask: SubtaskItem, instructionId?: string) =>
      setConfirm({
        mode: 'urgent_subtask',
        title: `从 #${subtask.seq} 加急并行`,
        description: instructionId
          ? `将「${subtask.pendingInstructions?.find((item) => item.id === instructionId)?.title}」拆成独立卡片并新开会话，其余队列不变。`
          : subtask.status === 'waiting'
            ? '将这张排队中的卡片移出叠层，独立执行。'
            : '请填写要并行处理的指令。新卡独立执行，不中断原会话。',
        confirmLabel: '立即加急执行',
        showEnginePicker: true,
        defaultEngine: subtask.engine,
        onConfirm: ({ note, attachments, engine }) =>
          ctrl.triggerUrgent({
            subtaskId: subtask.id,
            instructionId,
            engine: engine ?? subtask.engine,
            note,
            attachments
          })
      }),

    requestUrgentNativeMessage: (
      subtask: SubtaskItem,
      native: { messageId: string; title: string; text: string }
    ) =>
      setConfirm({
        mode: 'urgent_subtask',
        title: `加急新开对话 · #${subtask.seq}`,
        description: `将排队消息「${native.title}」移出原会话队列，立即新开独立对话并行执行（不中断当前任务）。`,
        confirmLabel: '加急新开对话',
        showEnginePicker: true,
        defaultEngine: subtask.engine,
        onConfirm: async ({ note, attachments, engine }) => {
          await removeNativeQueuedMessage(subtask.id, native.messageId)
          await ctrl.triggerUrgent({
            subtaskId: subtask.id,
            engine: engine ?? subtask.engine,
            note: [native.text, note].filter(Boolean).join('\n\n'),
            attachments
          })
        }
      }),

    handleDropBigTask: (sourceId: string, targetId: string, zone: 'before' | 'merge' | 'after') => {
      if (zone === 'before' || zone === 'after') {
        void ctrl.reorderBigTask(sourceId, targetId, zone)
        return
      }
      const source = state.bigTasks.find((b) => b.id === sourceId)
      const target = state.bigTasks.find((b) => b.id === targetId)
      if (!source || !target) {
        return
      }
      setConfirm({
        mode: 'merge_big_task',
        title: `合并大任务「${source.title}」->「${target.title}」`,
        description:
          '确认后由 Teto 后台异步融合置顶定论与分支 L2 记忆，全部小任务无损迁入，旧大任务完整快照保留在回收站。',
        confirmLabel: '确认合并大任务',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.mergeBigTasks({ sourceId, targetId, reason: note, attachments })
          void window.api.orchestrationBoard
            .refineTaskLabels({
              mode: 'big_task_only',
              bigTaskId: targetId,
              newInstruction: `合并大任务「${source.title}」：${note || ''}`
            })
            .catch(() => undefined)
          toast.success(`已合并大任务至「${target.title}」，Teto 正在后台融合定论并同步 L2`)
        }
      })
    },

    handleDropSubtaskOnBigTask: (subtaskId: string, targetBigTask: BigTaskItem) => {
      const sub = state.subtasks.find((s) => s.id === subtaskId)
      if (!sub) {
        return
      }
      setConfirm({
        mode: 'absorb_subtask',
        title: `吸收 #${sub.seq} 结论进「${targetBigTask.title}」`,
        description:
          '由 Teto 后台提炼该任务对话结论，原地更新大任务置顶定论并同步分支唯一 L2 笔记，原卡快照保留在回收站。',
        confirmLabel: '确认吸收记忆',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.absorbOrDiscard({
            subtaskId,
            mode: 'absorb',
            targetBigTaskId: targetBigTask.id,
            reason: note,
            attachments
          })
          void window.api.orchestrationBoard
            .refineTaskLabels({
              mode: 'big_task_only',
              bigTaskId: targetBigTask.id,
              newInstruction: `吸收 #${sub.seq}「${sub.title}」：${note || ''}`
            })
            .catch(() => undefined)
          toast.success(`已吸收 #${sub.seq} 至「${targetBigTask.title}」，Teto 正在后台提炼定论`)
        }
      })
    },

    handleDropSubtaskOnSubtask: (sourceId: string, target: SubtaskItem) => {
      const source = state.subtasks.find((s) => s.id === sourceId)
      if (!source) {
        return
      }
      setConfirm({
        mode: 'merge_subtask',
        title: `关联小任务 #${source.seq} -> #${target.seq}`,
        description:
          '可选择将两张卡无损合流到同一会话（关闭重复对话），或将原任务挂在目标任务之后形成串行接力叠层。',
        confirmLabel: '确认执行',
        onConfirm: async ({ note, attachments, subtaskMergeAction }) => {
          if (subtaskMergeAction === 'queue_after') {
            const saved = await ctrl.mutate((prev) => {
              const current = prev.subtasks.find((item) => item.id === sourceId)
              if (!current || current.status !== 'waiting') {
                return prev
              }
              const attached = attachSubtaskToChain(prev, { sourceId, anchorId: target.id, note })
              return attached === prev || !attachments.length
                ? attached
                : {
                    ...attached,
                    subtasks: attached.subtasks.map((s) =>
                      s.id === sourceId
                        ? { ...s, attachments: [...s.attachments, ...attachments] }
                        : s
                    )
                  }
            })
            if (!saved.subtasks.find((item) => item.id === sourceId)?.blockedBySubtaskId) {
              toast.error('只能移动尚未启动的独立卡片，不能将已执行的会话改为排队')
              return
            }
            toast.success(`已将 #${source.seq} 排在 #${target.seq} 后面接力叠层`)
            return
          }
          const outcome = await ctrl.mergeSubtasks({
            sourceId,
            targetId: target.id,
            reason: note,
            attachments
          })
          void window.api.orchestrationBoard
            .refineTaskLabels({
              mode: 'subtask_and_big_task',
              bigTaskId: target.bigTaskId,
              subtaskId: target.id,
              newInstruction: `合流 #${source.seq}「${source.title}」：${note || source.notes.slice(0, 200)}`
            })
            .catch(() => undefined)
          const details = [
            outcome?.closedSourceTab ? `已关闭 #${source.seq} 旧对话` : null,
            outcome?.injectedIntoTarget
              ? `Teto 已压缩增量上下文注入 #${target.seq}`
              : outcome?.compressMode === 'same_session_skip'
                ? '同会话免唤醒已沉淀'
                : outcome?.compressMode === 'no_pending_skip'
                  ? 'Teto 确认无新待办，已免唤醒沉淀'
                  : null
          ]
            .filter(Boolean)
            .join('，')
          toast.success(
            details ? `已合流至 #${target.seq}（${details}）` : `已合流至 #${target.seq}`
          )
        }
      })
    },

    handleDropSubtaskOnTrash: (subtaskId: string) => {
      const sub = state.subtasks.find((s) => s.id === subtaskId)
      if (!sub) {
        return
      }
      setConfirm({
        mode: 'discard_subtask',
        title: `安全移出 #${sub.seq} ${sub.title}`,
        description: '默认保留工作区代码与历史会话；卡片完整快照存入回收站可随时无损捞回。',
        confirmLabel: '移入回收站',
        destructive: true,
        onConfirm: async ({ note, attachments }) => {
          await ctrl.absorbOrDiscard({ subtaskId, mode: 'delete', reason: note, attachments })
          toast.info(`#${sub.seq} 已安全移入回收站`)
        }
      })
    }
  }
}
