import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  isVocaloidPresetBotName,
  normalizeOrchestrationBotConfig
} from '../../shared/orchestration-board/orchestration-bot-config'
import type {
  AvailableBotSummary,
  BotCapabilityRole,
  DirectBotDispatchResult,
  OrchestrationBoardState,
  RichAttachment
} from '../../shared/orchestration-board/orchestration-board-types'
import { runtimeBotChats, startBotSession } from '../bots/bot-chat-session'
import { showBotSessionTab } from '../bots/bot-session-tab-show'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { readBotInjectedCapabilities } from './orchestration-board-bot-capabilities'
import { orchestrationBoardStore } from './orchestration-board-store'

const PRESET_ROLE_BOT_NAME: Record<BotCapabilityRole, string> = {
  dispatcher: 'miku',
  intake: 'gumi',
  memory: 'teto'
}

function bindingIdForRole(
  config: ReturnType<typeof normalizeOrchestrationBotConfig>,
  role: BotCapabilityRole
): string | null {
  if (role === 'dispatcher') {
    return config.roleBindings.dispatcherBotId
  }
  if (role === 'intake') {
    return config.roleBindings.intakeBotId
  }
  return config.roleBindings.memoryBotId
}

/**
 * Resolves which Orca Bot serves an orchestration role:
 * 1. Explicit user binding in `botConfig.roleBindings` (works regardless of Vocaloid preset toggle).
 * 2. Built-in Vocaloid preset bot only when `vocaloidPresetEnabled` is on and not hidden.
 * 3. Otherwise `null` (decoupled model-only mode).
 */
export function resolveBoundRoleBot(
  runtime: OrcaRuntimeService | undefined,
  state: Pick<OrchestrationBoardState, 'botConfig'> | null | undefined,
  role: BotCapabilityRole
): Bot | null {
  const bots = runtime?.bots?.list?.() ?? []
  if (bots.length === 0) {
    return null
  }
  const config = normalizeOrchestrationBotConfig(state?.botConfig)
  const explicitId = bindingIdForRole(config, role)
  if (explicitId) {
    const explicit = bots.find((bot) => bot.id === explicitId && !bot.paused)
    if (explicit) {
      return explicit
    }
  }
  if (!config.vocaloidPresetEnabled || config.hideVocaloidPresetBots) {
    return null
  }
  const presetName = PRESET_ROLE_BOT_NAME[role]
  return bots.find((bot) => bot.name.trim().toLowerCase() === presetName && !bot.paused) ?? null
}

export async function listAvailableBotsWithCapabilities(
  runtime: OrcaRuntimeService | undefined
): Promise<AvailableBotSummary[]> {
  const bots = runtime?.bots?.list?.() ?? []
  return Promise.all(
    bots.map(async (bot) => {
      const folder = bot.folder || botFolderName(bot.name)
      const injectedCapabilities = await readBotInjectedCapabilities(folder)
      return {
        id: bot.id,
        name: bot.name,
        agent: bot.agent,
        avatarColor: bot.avatarColor ?? undefined,
        paused: Boolean(bot.paused),
        isVocaloidPreset: isVocaloidPresetBotName(bot.name),
        injectedCapabilities
      }
    })
  )
}

function formatDirectBotMessage(
  text: string,
  attachments?: readonly RichAttachment[]
): {
  body: string
  images: { path: string }[]
} {
  const trimmed = text.trim()
  const files = (attachments ?? []).filter((att) => att.kind !== 'image' || !att.path)
  const images = (attachments ?? [])
    .filter(
      (att): att is RichAttachment & { path: string } => att.kind === 'image' && Boolean(att.path)
    )
    .map((att) => ({ path: att.path }))
  const fileLines = files.map((att) => (att.path ? `- ${att.name}: ${att.path}` : `- ${att.name}`))
  const parts = [
    trimmed || (images.length > 0 ? '请查看附件图片并处理。' : '请查看附件文件并处理。'),
    ...(fileLines.length > 0 ? [`附件：\n${fileLines.join('\n')}`] : [])
  ]
  return { body: parts.join('\n\n'), images }
}

export type DispatchToBotInput = {
  botId?: string | null
  text: string
  title?: string
  attachments?: RichAttachment[]
  openNewChat?: boolean
  focusNewChat?: boolean
}

/** Dispatches a message directly to any user-selected Orca Bot, opening a fresh conversation by default. */
export async function dispatchPromptDirectlyToBot(
  runtime: OrcaRuntimeService | undefined,
  input: DispatchToBotInput
): Promise<DirectBotDispatchResult> {
  if (!runtime?.bots) {
    return {
      ok: false,
      botId: null,
      botName: null,
      sessionId: null,
      openedNewChat: false,
      error: 'Orca Bot 运行时暂不可用'
    }
  }
  const state = await orchestrationBoardStore.getState().catch(() => null)
  const config = normalizeOrchestrationBotConfig(state?.botConfig)
  const requestedId = input.botId?.trim() || config.directDispatch.targetBotId
  const targetBot = requestedId
    ? (runtime.bots.list().find((entry) => entry.id === requestedId) ?? null)
    : resolveBoundRoleBot(runtime, state, 'dispatcher')

  if (!targetBot) {
    return {
      ok: false,
      botId: requestedId ?? null,
      botName: config.directDispatch.targetBotName,
      sessionId: null,
      openedNewChat: false,
      error: '未找到配置的直交 Bot，请在编排设置「机器人与角色」中重新选择'
    }
  }

  if (targetBot.paused) {
    await runtime.bots.update(targetBot.id, { paused: false }).catch(() => undefined)
  }

  const openNewChat = input.openNewChat ?? config.directDispatch.openNewChat ?? true
  const focusNewChat = input.focusNewChat ?? config.directDispatch.focusNewChat ?? false
  const { body, images } = formatDirectBotMessage(input.text, input.attachments)
  const conversationTitle =
    input.title?.trim() ||
    (input.text.split('\n').find((line) => line.trim()) || `直交 ${targetBot.name}`)
      .trim()
      .slice(0, 32)

  try {
    if (openNewChat) {
      const sessionId = await startBotSession(runtime, targetBot, {
        actsFor: { actsFor: [...OWNER_ACTS_FOR] },
        userConversationName: conversationTitle,
        message: {
          text: body,
          clientMessageId: mintAgentSessionOperationId(Date.now()),
          ...(images.length > 0 ? { run: { images } } : {})
        }
      })
      const shouldFocus = focusNewChat && !isBackgroundLaunch()
      await showBotSessionTab(runtime, targetBot, sessionId, { activate: shouldFocus }).catch(
        () => undefined
      )
      if (shouldFocus) {
        runtime.focusLaunchedChatInHostWindow(
          folderWorkspaceKey(targetBot.folderWorkspaceId),
          sessionId,
          { inPlace: true }
        )
      }
      return {
        ok: true,
        botId: targetBot.id,
        botName: targetBot.name,
        sessionId,
        openedNewChat: true
      }
    }

    const delivered = await runtimeBotChats(runtime).sendToChat(
      targetBot.id,
      'owner',
      body,
      undefined,
      images.length > 0 ? { images } : undefined
    )
    if (delivered.outcome.kind === 'refused') {
      const reason = delivered.outcome.refusal.message || delivered.outcome.refusal.code
      return {
        ok: false,
        botId: targetBot.id,
        botName: targetBot.name,
        sessionId: delivered.sessionId,
        openedNewChat: false,
        error: `${targetBot.name} 拒收消息：${reason}`
      }
    }
    return {
      ok: true,
      botId: targetBot.id,
      botName: targetBot.name,
      sessionId: delivered.sessionId,
      openedNewChat: false
    }
  } catch (error) {
    return {
      ok: false,
      botId: targetBot.id,
      botName: targetBot.name,
      sessionId: null,
      openedNewChat: openNewChat,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
