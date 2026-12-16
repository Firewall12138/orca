import { toast } from 'sonner'
import { normalizeOrchestrationBotConfig } from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  BigTaskItem,
  OrchestrationBoardState,
  StagingCard,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { resolveMikuDispatchTarget } from '../../../../shared/orchestration-board/orchestration-miku-router'
import { relayTargets } from '../../../../shared/orchestration-board/orchestration-subtask-chain'
import type { RichConfirmRequest } from './RichConfirmDialog'
import type { useOrchestrationBoardController } from './use-orchestration-board-controller'

type Controller = ReturnType<typeof useOrchestrationBoardController>

export function buildStagingDragConfirmHandlers(
  ctrl: Controller,
  setConfirm: (req: RichConfirmRequest | null) => void
) {
  const { state } = ctrl

  return {
    handleDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => {
      const card = state.stagingCards.find((c) => c.id === stagingCardId)
      if (!card) {
        return
      }
      setConfirm({
        mode: 'intake_big_task',
        title: `将待办装配进「${targetBigTask.title}」`,
        description: `待办：${card.title}`,
        runningSubtasks: relayTargets(state.subtasks, targetBigTask.id),
        confirmLabel: '装配并执行',
        showEnginePicker: true,
        defaultEngine: targetBigTask.defaultEngine,
        onConfirm: async ({ note, attachments, engine, relayTargetId }) => {
          await ctrl.intakeIntoBigTask({
            bigTaskId: targetBigTask.id,
            blockedBySubtaskId: relayTargetId,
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
        preferQueue: target.status === 'running',
        title: `将待办挂靠到 #${target.seq} ${target.title}`,
        description: `待办：${card.title}`,
        confirmLabel: '确认处理',
        defaultEngine: target.engine,
        onConfirm: async ({ note, attachments, engine, subtaskDropAction }) => {
          const extra = [card.body, note].filter(Boolean).join('\n\n')
          const allAtts = [...card.attachments, ...attachments]
          if (subtaskDropAction === 'append') {
            const current = ctrl.getState()
            const owner = current.subtasks.find((item) => item.id === target.id)
            const run = owner?.runs.find((item) => item.id === owner.activeRunId)
            if (!owner || !current.stagingCards.some((item) => item.id === card.id)) {
              toast.error('任务或待办已变更，未追加')
              return
            }
            const live = owner.status === 'running'
            if (live) {
              if (!run?.sessionId || run.awaitingDispatch) {
                toast.info('会话尚未就绪，待办已保留。可选择排在后面接力。')
                return
              }
              const sent = await window.api.orchestrationBoard
                .sendToSession({
                  sessionId: run.sessionId,
                  prompt: `[任务 #${owner.seq} 补充上下文]\n${extra || card.title}`,
                  attachments: allAtts
                })
                .catch(() => null)
              if (!sent?.ok) {
                toast.error('未确认补充内容送达，待办已保留')
                return
              }
            }
            const saved = await ctrl.mutate((prev: OrchestrationBoardState) =>
              !prev.subtasks.some((s) => s.id === target.id && s.activeRunId === owner.activeRunId)
                ? prev
                : {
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
                  }
            )
            if (saved.stagingCards.some((item) => item.id === card.id)) {
              toast.info('执行回合已切换，请核对原会话，待办已保留')
              return
            }
            toast.success(
              live
                ? `已向 #${target.seq} 原会话投递补充内容`
                : `已保存至 #${target.seq} 备注，未启动会话`
            )
            return
          }
          if (subtaskDropAction === 'urgent') {
            await ctrl.intakeIntoBigTask({
              bigTaskId: target.bigTaskId,
              title: card.title,
              engine: engine ?? target.engine,
              notes: `来自 #${target.seq}「${target.title}」的并行任务。\n${extra}`,
              attachments: allAtts,
              stagingCardId: card.id,
              feishuOrigin: card.feishuOrigin
            })
            return
          }
          await ctrl.intakeIntoBigTask({
            bigTaskId: target.bigTaskId,
            title: card.title,
            notes: extra,
            attachments: allAtts,
            feishuOrigin: card.feishuOrigin,
            engine: engine ?? target.engine,
            stagingCardId: card.id,
            blockedBySubtaskId: target.id
          })
        }
      })
    },

    handleDropCardOnMiku: (card: StagingCard) => {
      const direct = normalizeOrchestrationBotConfig(state.botConfig).directDispatch
      if (direct.mode === 'bot_chat' && direct.targetBotId) {
        const botName = direct.targetBotName?.trim() || '目标 Bot'
        const chatMode = direct.openNewChat ? '开启独立新对话' : '发送到主对话'
        setConfirm({
          mode: 'staging_to_miku',
          title: `直交「${botName}」`,
          description: `将待办「${card.title}」直接发送给「${botName}」（${chatMode}），发送成功后从待办箱移除。`,
          confirmLabel: `直交 ${botName}`,
          onConfirm: async ({ note, attachments }) => {
            const res = await window.api.orchestrationBoard.dispatchToBot({
              botId: direct.targetBotId,
              title: card.title,
              text: [card.body, note].filter(Boolean).join('\n\n'),
              attachments: [...card.attachments, ...attachments],
              openNewChat: direct.openNewChat,
              focusNewChat: direct.focusNewChat
            })
            if (!res.ok) {
              toast.error(res.error ?? `直交「${botName}」失败`)
              return
            }
            await ctrl.mutate((prev) => ({
              ...prev,
              stagingCards: prev.stagingCards.filter((item) => item.id !== card.id)
            }))
            toast.success(
              res.openedNewChat
                ? `已为「${res.botName ?? botName}」开启新对话并发送`
                : `已发送至「${res.botName ?? botName}」主对话`
            )
          }
        })
        return
      }
      const resolved = resolveMikuDispatchTarget(state, {
        title: card.title,
        body: card.body,
        preferredRequirementId: card.requirementId
      })
      const gumiSuggestion = card.suggestion
      setConfirm({
        mode: 'staging_to_miku',
        title: '看板自动路由调度',
        description: resolved
          ? `将路由至需求「${resolved.requirement.name}」${resolved.bigTask ? ` / 「${resolved.bigTask.title}」` : ''}（${resolved.reason}）。`
          : gumiSuggestion
            ? `预分流建议归属「${gumiSuggestion.requirementName}」（${gumiSuggestion.reason}），将结合该参考完成精准路由并调度执行。`
            : '将结合需求上下文完成精准路由与调度（若信息不足则留在待办箱继续研判，不会误投当前工作区）。',
        confirmLabel: '确认自动派单',
        onConfirm: async ({ note, attachments }) => {
          await ctrl.dispatchToMiku({
            title: card.title,
            text: [card.body, note].filter(Boolean).join('\n\n'),
            attachments: [...card.attachments, ...attachments],
            source: card.source,
            feishuOrigin: card.feishuOrigin,
            stagingCardId: card.id,
            preferredRequirementId: card.requirementId
          })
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
                      summary: null,
                      suggestion: null,
                      classifying: c.requirementId === null,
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
