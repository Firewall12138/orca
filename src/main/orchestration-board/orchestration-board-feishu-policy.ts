import type {
  FeishuBridgeSettings,
  FeishuMessageOrigin,
  MikuDispatchResult,
  OrchestrationBoardState,
  RichAttachment,
  StagingCard,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import { asLarkRecord, asLarkString } from '../lark/lark-http-transport'
import type { LarkInboundMessageEvent } from '../lark/lark-ws-events'
import type { ParsedFeishuInbound } from './orchestration-board-feishu-parser'
export { replyToFeishuOriginWithClient } from './orchestration-board-feishu-coalesce'

/** Returns true when the bot is explicitly @-mentioned in a non-p2p group/topic message. */
export function isFeishuBotMentioned(
  mentions: readonly LarkInboundMessageEvent['mentions'][number][] | undefined,
  bot: Pick<FeishuBridgeSettings, 'botOpenId' | 'botName'>
): boolean {
  if (!mentions || mentions.length === 0) {
    return false
  }
  const openId = bot.botOpenId?.trim()
  if (openId) {
    return mentions.some((m) => m.openId === openId)
  }
  const botName = bot.botName?.trim().toLowerCase()
  if (botName) {
    return mentions.some((m) => m.name?.trim().toLowerCase() === botName)
  }
  return false
}

/** `allowedChatIds` scopes group chats only; group/topic chats also require explicit @bot mention. */
export function isFeishuInboundAllowed(
  event: Pick<LarkInboundMessageEvent, 'chatId' | 'chatType' | 'senderOpenId'> & {
    mentions?: LarkInboundMessageEvent['mentions']
  },
  policy: Pick<FeishuBridgeSettings, 'allowedChatIds' | 'allowedSenderOpenIds'> &
    Partial<Pick<FeishuBridgeSettings, 'botOpenId' | 'botName'>>
):
  | { allowed: true }
  | { allowed: false; reason: 'chat_not_allowed' | 'sender_not_allowed' | 'bot_not_mentioned' } {
  const isDirectChat = event.chatType === 'p2p'
  if (
    !isDirectChat &&
    policy.allowedChatIds.length > 0 &&
    !policy.allowedChatIds.includes(event.chatId)
  ) {
    return { allowed: false, reason: 'chat_not_allowed' }
  }
  if (
    policy.allowedSenderOpenIds.length > 0 &&
    !policy.allowedSenderOpenIds.includes(event.senderOpenId)
  ) {
    return { allowed: false, reason: 'sender_not_allowed' }
  }
  if (
    !isDirectChat &&
    !isFeishuBotMentioned(event.mentions, {
      botOpenId: policy.botOpenId ?? '',
      botName: policy.botName ?? ''
    })
  ) {
    return { allowed: false, reason: 'bot_not_mentioned' }
  }
  return { allowed: true }
}

export function resolveFeishuInboundRoute(input: {
  chatType: string
  defaultRoute: 'staging' | 'miku'
  parsed: Pick<
    ParsedFeishuInbound,
    'directMikuRequested' | 'stagingOnlyRequested' | 'isPureForward'
  >
}): 'staging' | 'miku' {
  if (input.parsed.stagingOnlyRequested) {
    return 'staging'
  }
  const isDirectChat = input.chatType === 'p2p'
  if (isDirectChat && input.parsed.isPureForward && !input.parsed.directMikuRequested) {
    return 'staging'
  }
  if (input.parsed.directMikuRequested || input.defaultRoute === 'miku' || isDirectChat) {
    return 'miku'
  }
  return 'staging'
}

export function extractInteractiveCardText(content: string): string {
  try {
    const parsed = asLarkRecord(JSON.parse(content))
    if (!parsed) {
      return ''
    }
    const lines: string[] = []
    const title = asLarkString(parsed.title) ?? asLarkString(asLarkRecord(parsed.header)?.title)
    if (title) {
      lines.push(title)
    }
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk)
        return
      }
      const rec = asLarkRecord(node)
      if (!rec) {
        return
      }
      const text = asLarkString(rec.text) ?? asLarkString(rec.content)
      if (text?.trim()) {
        lines.push(text.trim())
      }
      for (const value of Object.values(rec)) {
        if (value && typeof value === 'object') {
          walk(value)
        }
      }
    }
    walk(parsed.elements)
    return [...new Set(lines)].join('\n').trim()
  } catch {
    return ''
  }
}

export function collectFeishuImageKeys(msgType: string, content: string): string[] {
  try {
    const parsed = asLarkRecord(JSON.parse(content))
    if (!parsed) {
      return []
    }
    if (msgType === 'image') {
      const key = asLarkString(parsed.image_key)
      return key ? [key] : []
    }
    if (msgType !== 'post' || !Array.isArray(parsed.content)) {
      return []
    }
    const keys: string[] = []
    for (const row of parsed.content) {
      if (!Array.isArray(row)) {
        continue
      }
      for (const node of row) {
        const rec = asLarkRecord(node)
        const key = rec?.tag === 'img' ? asLarkString(rec.image_key) : undefined
        if (key) {
          keys.push(key)
        }
      }
    }
    return keys
  } catch {
    return []
  }
}

export function formatStagingFeishuReply(input: {
  chatType: string
  isPureForward: boolean
  suggestedRequirementName?: string | null
}): string {
  if (input.chatType === 'p2p' && input.isPureForward) {
    return '已收入待办箱，GUMI 正在后台整理标题并预分流需求（不会自动开工）；如需立即执行，请直接回复本条消息补充指令，Miku 会结合预分流结果为你调度。'
  }
  const hint = input.suggestedRequirementName
    ? `（建议归属：${input.suggestedRequirementName}）`
    : ''
  return `已收到并落入待办收件箱${hint}；如需立即调度可回复「直派」或将默认路由设为 Miku。`
}

export function formatMikuDispatchFeishuReply(result: MikuDispatchResult): string {
  const target = [result.requirementName, result.bigTaskTitle].filter(Boolean).join(' / ')
  const seqLabel = result.subtaskSeq ? `任务 #${result.subtaskSeq}` : '新任务'
  const btNote = result.createdBigTask ? '已新建大任务并归入' : '归入'
  if (result.outcome === 'enqueued_running' || result.outcome === 'ephemeral_running') {
    return `已受理，${btNote}「${target || '默认需求'}」${seqLabel}，等待启动确认。`
  }
  if (result.outcome === 'enqueued_waiting') {
    return `已受理，${btNote}「${target || '默认需求'}」${seqLabel}（排队中）。`
  }
  if (result.outcome === 'appended_running') {
    return `已受理，已关联「${target || '默认需求'}」${seqLabel}。`
  }
  if (result.outcome === 'appended_waiting') {
    return `已受理，追加至「${target || '默认需求'}」${seqLabel}（排队中）。`
  }
  if (result.mikuNotified) {
    return `已收到，已转交 Miku 识别归属与拆单（${result.reason || '等待路由落地'}），分配完成后会自动同步。`
  }
  return `已收到并暂存待办，但唤醒 Miku 失败：${result.mikuError || '请检查 Orca 内 Miku Bot 状态'}。`
}

export function mergeUniqueFeishuAttachments(
  primary: readonly RichAttachment[],
  secondary: readonly RichAttachment[]
): RichAttachment[] {
  const seen = new Set(primary.map((att) => att.path || att.id))
  return [...primary, ...secondary.filter((att) => !seen.has(att.path || att.id))].slice(0, 6)
}

export function buildInboundFeishuStagingCard(input: {
  now: number
  title: string
  body: string
  attachments: RichAttachment[]
  route: 'staging' | 'miku'
  feishuOrigin: FeishuMessageOrigin
  suggestion: StagingSuggestion | null
  absorbed?: StagingCard
}): StagingCard {
  const highConf = input.suggestion && input.suggestion.confidence >= 0.9 ? input.suggestion : null
  return {
    id: `stg-${input.now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: input.title,
    body: input.body,
    summary: input.absorbed?.summary ?? null,
    attachments: input.attachments,
    source: 'feishu',
    requirementId: null,
    suggestion: highConf ?? input.absorbed?.suggestion ?? null,
    classifying: input.route === 'staging' && !highConf,
    feishuOrigin: input.feishuOrigin,
    createdAt: input.now
  }
}

export function appendInboundCardToBoardState(
  prev: OrchestrationBoardState,
  input: {
    card: StagingCard
    route: 'staging' | 'miku'
    absorbedId?: string
    parentIdSet: ReadonlySet<string>
    now: number
  }
): OrchestrationBoardState {
  const origin = input.card.feishuOrigin!
  return {
    ...prev,
    stagingCards: [
      input.card,
      ...prev.stagingCards.filter(
        (item) =>
          item.id !== input.absorbedId &&
          !(item.feishuOrigin?.messageId && input.parentIdSet.has(item.feishuOrigin.messageId))
      )
    ],
    feishu: {
      ...prev.feishu,
      recentInbound: [
        {
          id: input.card.id,
          messageId: origin.messageId,
          chatId: origin.chatId,
          senderOpenId: origin.senderOpenId ?? '',
          preview: input.card.title,
          routedTo: input.route,
          receivedAt: input.now
        },
        ...prev.feishu.recentInbound
      ].slice(0, 20)
    }
  }
}

type FeishuParentRefs = { quotedMessageId?: string; parentId?: string; rootId?: string }

export const collectFeishuParentIds = (refs: FeishuParentRefs): string[] => [
  ...new Set([refs.quotedMessageId, refs.parentId, refs.rootId].filter(Boolean) as string[])
]

export function findAbsorbedFeishuStagingCard(
  stagingCards: readonly StagingCard[],
  refs: FeishuParentRefs
): StagingCard | undefined {
  const ids = new Set(collectFeishuParentIds(refs))
  return stagingCards.find(
    (c) =>
      c.source === 'feishu' &&
      Boolean(c.feishuOrigin?.messageId) &&
      ids.has(c.feishuOrigin!.messageId)
  )
}

export function isFeishuForwardAlreadyHandled(
  state: Pick<OrchestrationBoardState, 'subtasks' | 'stagingCards'>,
  messageId: string
): boolean {
  const hit = (o?: FeishuMessageOrigin | null) =>
    o?.messageId === messageId || o?.rootId === messageId
  return Boolean(
    messageId &&
    (state.subtasks.some((s) => hit(s.feishuOrigin)) ||
      state.stagingCards.some((c) => hit(c.feishuOrigin)))
  )
}
