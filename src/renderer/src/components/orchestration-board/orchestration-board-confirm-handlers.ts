import { toast } from 'sonner'
import type {
  BigTaskItem,
  OrchestrationBoardState,
  StagingCard,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { RichConfirmRequest } from './RichConfirmDialog'
import type { useOrchestrationBoardController } from './use-orchestration-board-controller'

type Controller = ReturnType<typeof useOrchestrationBoardController>

export function buildBoardDragConfirmHandlers(
  ctrl: Controller,
  setConfirm: (req: RichConfirmRequest | null) => void
) {
  const { state } = ctrl

  return {
    requestQuickAddSubtask: (bigTask: BigTaskItem) => {
      setConfirm({
        mode: 'intake_big_task',
        title: `向「${bigTask.title}」添加小任务`,
        description: '若有空闲热槽位将自动复用执行（高缓存命中），否则自动进入等待队列。',
        confirmLabel: '加入大任务',
        showEnginePicker: true,
        defaultEngine: bigTask.defaultEngine,
        onConfirm: async ({ note, attachments, engine }) => {
          const title = (note.split('\n')[0] || '新小任务').trim().slice(0, 28)
          await ctrl.intakeIntoBigTask({
            bigTaskId: bigTask.id,
            title,
            notes: note,
            attachments,
            engine
          })
        }
      })
    },

    requestUrgentSubtask: (subtask: SubtaskItem) => {
      setConfirm({
        mode: 'urgent_subtask',
        title: `加急并行执行 #${subtask.seq} ${subtask.title}`,
        description: '将临时开启并发对话槽位立即执行，完成后自动合回大任务记忆并回收临时槽位。',
        confirmLabel: '立即加急执行',
        showEnginePicker: true,
        defaultEngine: subtask.engine,
        onConfirm: async ({ note, attachments, engine }) => {
          await ctrl.triggerUrgent({
            subtaskId: subtask.id,
            engine: engine ?? subtask.engine,
            note,
            attachments
          })
        }
      })
    },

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
        description: '确认后后台异步融合状态与全部小任务，旧大任务完整快照保留在回收站可随时还原。',
        confirmLabel: '确认合并大任务',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.mergeBigTasks({ sourceId, targetId, reason: note, attachments })
          toast.success(`已合并大任务至「${target.title}」`)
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
        description: '提取该任务定论并写入大任务置顶事实，原卡完整快照存入归档回收站。',
        confirmLabel: '确认吸收记忆',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.absorbOrDiscard({
            subtaskId,
            mode: 'absorb',
            targetBigTaskId: targetBigTask.id,
            reason: note,
            attachments
          })
          toast.success(`已吸收 #${sub.seq} 至「${targetBigTask.title}」`)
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
        title: `合并小任务 #${source.seq} -> #${target.seq}`,
        description: '将两张卡的执行记录、附件与补充说明合并到目标任务，原卡快照保留在回收站。',
        confirmLabel: '确认合并小任务',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.mergeSubtasks({ sourceId, targetId: target.id, reason: note, attachments })
          toast.success(`已合流至 #${target.seq}`)
        }
      })
    },

    handleDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => {
      const card = state.stagingCards.find((c) => c.id === stagingCardId)
      if (!card) {
        return
      }
      setConfirm({
        mode: 'intake_big_task',
        title: `将待办装配进「${targetBigTask.title}」`,
        description: `待办：${card.title}（有空闲热槽位将直接复用执行，否则排队等待）`,
        confirmLabel: '装配并入列',
        showEnginePicker: true,
        defaultEngine: targetBigTask.defaultEngine,
        onConfirm: async ({ note, attachments, engine }) => {
          await ctrl.intakeIntoBigTask({
            bigTaskId: targetBigTask.id,
            title: card.title,
            notes: [card.body, note].filter(Boolean).join('\n\n'),
            attachments: [...card.attachments, ...attachments],
            feishuOrigin: card.feishuOrigin,
            engine,
            stagingCardId: card.id
          })
        }
      })
    },

    handleDropStagingOnSubtask: (stagingCardId: string, target: SubtaskItem) => {
      const card = state.stagingCards.find((c) => c.id === stagingCardId)
      if (!card) {
        return
      }
      setConfirm({
        mode: 'staging_to_subtask',
        title: `将待办挂靠到 #${target.seq} ${target.title}`,
        description: `待办：${card.title}`,
        confirmLabel: '确认处理',
        defaultEngine: target.engine,
        onConfirm: async ({ note, attachments, engine, subtaskDropAction }) => {
          const extra = [card.body, note].filter(Boolean).join('\n\n')
          const allAtts = [...card.attachments, ...attachments]
          if (subtaskDropAction === 'append') {
            await ctrl.mutate((prev: OrchestrationBoardState) => ({
              ...prev,
              stagingCards: prev.stagingCards.filter((c) => c.id !== card.id),
              subtasks: prev.subtasks.map((s) =>
                s.id !== target.id
                  ? s
                  : {
                      ...s,
                      notes: [s.notes, extra].filter(Boolean).join('\n\n'),
                      attachments: [...s.attachments, ...allAtts],
                      updatedAt: Date.now()
                    }
              )
            }))
            toast.success(`已补充上下文至 #${target.seq}`)
            return
          }
          if (subtaskDropAction === 'urgent') {
            await ctrl.triggerUrgent({
              subtaskId: target.id,
              engine: engine ?? target.engine,
              note: extra,
              attachments: allAtts
            })
            await ctrl.mutate((prev) => ({
              ...prev,
              stagingCards: prev.stagingCards.filter((c) => c.id !== card.id)
            }))
            return
          }
          await ctrl.intakeIntoBigTask({
            bigTaskId: target.bigTaskId,
            title: card.title,
            notes: extra,
            attachments: allAtts,
            feishuOrigin: card.feishuOrigin,
            engine: engine ?? target.engine,
            stagingCardId: card.id
          })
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
    },

    handleDropCardOnMiku: (card: StagingCard) => {
      const targetBt =
        state.bigTasks.find(
          (b) => b.requirementId === (card.requirementId ?? state.activeRequirementId)
        ) ?? state.bigTasks[0]
      setConfirm({
        mode: 'staging_to_miku',
        title: '交由 Miku 自主调度',
        description: targetBt
          ? `Miku 将结合上下文装配进「${targetBt.title}」并自动选择空闲热槽位。`
          : '将交由 Miku 创建需求并安排执行。',
        confirmLabel: '派给 Miku',
        onConfirm: async ({ note, attachments }) => {
          await (targetBt
            ? ctrl.intakeIntoBigTask({
                bigTaskId: targetBt.id,
                title: card.title,
                notes: [card.body, note].filter(Boolean).join('\n\n'),
                attachments: [...card.attachments, ...attachments],
                feishuOrigin: card.feishuOrigin,
                stagingCardId: card.id
              })
            : ctrl.createRequirement({ rawContext: `${card.body}\n${note}` }))
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards.filter((c) => c.id !== card.id)
          }))
        }
      })
    },

    handleMergeStagingCards: (sourceId: string, targetCard: StagingCard) => {
      const source = state.stagingCards.find((c) => c.id === sourceId)
      if (!source) {
        return
      }
      setConfirm({
        mode: 'merge_staging',
        title: '合并两张待办卡片',
        description: `将「${source.title}」合并到「${targetCard.title}」中，保留全部附件。`,
        confirmLabel: '合并待办',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards
              .filter((c) => c.id !== source.id)
              .map((c) =>
                c.id !== targetCard.id
                  ? c
                  : {
                      ...c,
                      body: [c.body, source.body, note].filter(Boolean).join('\n\n'),
                      attachments: [...c.attachments, ...source.attachments, ...attachments]
                    }
              )
          }))
          toast.success('已合并待办卡片')
        }
      })
    }
  }
}
