import { toast } from 'sonner'
import { normalizeOrchestrationBotConfig } from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  OrchestrationBoardState,
  RichAttachment
} from '../../../../shared/orchestration-board/orchestration-board-types'

export async function dispatchInboxInputByConfig(
  state: OrchestrationBoardState,
  input: { text: string; attachments: RichAttachment[] },
  fallbackDispatchToMiku: (input: {
    text: string
    attachments: RichAttachment[]
    source: 'local'
  }) => Promise<unknown>
): Promise<void> {
  const direct = normalizeOrchestrationBotConfig(state.botConfig).directDispatch
  if (direct.mode === 'bot_chat' && direct.targetBotId) {
    const res = await window.api.orchestrationBoard.dispatchToBot({
      botId: direct.targetBotId,
      text: input.text,
      attachments: input.attachments,
      openNewChat: direct.openNewChat,
      focusNewChat: direct.focusNewChat
    })
    if (!res.ok) {
      toast.error(res.error ?? '直交 Bot 失败')
      return
    }
    toast.success(
      res.openedNewChat
        ? `已为「${res.botName ?? 'Bot'}」开启新对话并发送`
        : `已发送至「${res.botName ?? 'Bot'}」主对话`
    )
    return
  }
  await fallbackDispatchToMiku({ ...input, source: 'local' })
}
