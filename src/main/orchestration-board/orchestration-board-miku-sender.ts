import { BrowserWindow } from 'electron'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveBoundRoleBot } from './orchestration-board-bot-resolver'
import type { MikuDispatcherDeps } from './orchestration-board-miku'
import { orchestrationBoardStore } from './orchestration-board-store'

export function broadcastLaunchSubtask(subtaskId: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('orchestrationBoard:launchSubtask', { subtaskId })
    }
  }
}

export function buildMikuBotSender(
  runtime?: OrcaRuntimeService
): MikuDispatcherDeps['sendToMikuBot'] {
  return async (prompt, images) => {
    const state = await orchestrationBoardStore.getState().catch(() => null)
    const dispatcherBot = resolveBoundRoleBot(runtime, state, 'dispatcher')
    if (!runtime?.bots || !dispatcherBot) {
      return {
        ok: false,
        sessionId: null,
        error:
          '未绑定调度机器人，已保留在待办箱（可在编排设置「机器人与角色」绑定自建 Bot 或启用预设）'
      }
    }
    try {
      const delivered = await runtimeBotChats(runtime).sendToChat(
        dispatcherBot.id,
        'owner',
        prompt,
        undefined,
        images?.length ? { images } : undefined
      )
      if (delivered.outcome.kind === 'refused') {
        const reason = delivered.outcome.refusal.message || delivered.outcome.refusal.code
        return {
          ok: false,
          sessionId: delivered.sessionId,
          error: `${dispatcherBot.name} 拒收消息: ${reason}`
        }
      }
      return { ok: true, sessionId: delivered.sessionId }
    } catch (error) {
      return {
        ok: false,
        sessionId: null,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }
}
