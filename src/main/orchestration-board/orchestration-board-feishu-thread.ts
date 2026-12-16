import type { RichAttachment } from '../../shared/orchestration-board/orchestration-board-types'
import { asLarkRecord, asLarkString } from '../lark/lark-http-transport'
import type { LarkListedMessage, LarkRestClient } from '../lark/lark-rest-client'
import type { LarkInboundMessageEvent } from '../lark/lark-ws-events'
import { collectFeishuImageKeys } from './orchestration-board-feishu-policy'

const MAX_THREAD_PAGES = 2
const MAX_THREAD_MESSAGES = 40
const BOT_RECEIPT_PREFIX_RE = /^(?:已受理，|已收到并|已收入待办箱|Miku 已完成识别)/

export type ThreadContextDeps = {
  extractRecordText: (msgType: string, bodyContent: string, botOpenId?: string) => string
  downloadImages: (
    client: LarkRestClient,
    messageId: string,
    imageKeys: readonly string[],
    limit: number
  ) => Promise<RichAttachment[]>
  expandMergeForward: (
    client: LarkRestClient,
    messageId: string,
    limit: number,
    botOpenId?: string
  ) => Promise<{ text: string; attachments: RichAttachment[] }>
}

async function fetchSingleMessageRecord(
  client: LarkRestClient,
  messageId: string
): Promise<{ message: LarkListedMessage; rawItems: unknown[] } | null> {
  try {
    const raw = await client.authedGet(`/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`)
    const items = Array.isArray(asLarkRecord(raw.data)?.items)
      ? (asLarkRecord(raw.data)?.items as unknown[])
      : []
    const root =
      items
        .map((item) => asLarkRecord(item))
        .find((rec) => asLarkString(rec?.message_id) === messageId) ?? asLarkRecord(items[0])
    if (!root) {
      return null
    }
    const sender = asLarkRecord(root.sender)
    return {
      rawItems: items,
      message: {
        messageId: asLarkString(root.message_id) ?? messageId,
        rootId: asLarkString(root.root_id),
        parentId: asLarkString(root.parent_id),
        threadId: asLarkString(root.thread_id),
        chatId: asLarkString(root.chat_id),
        msgType: asLarkString(root.msg_type) ?? 'text',
        createTime: asLarkString(root.create_time),
        senderId: asLarkString(sender?.id),
        senderType: asLarkString(sender?.sender_type),
        bodyContent: asLarkString(asLarkRecord(root.body)?.content)
      }
    }
  } catch (error) {
    console.warn('[orchestration-feishu] fetch single message failed', messageId, error)
    return null
  }
}

async function listAllThreadMessages(
  client: LarkRestClient,
  threadId: string
): Promise<LarkListedMessage[]> {
  const all: LarkListedMessage[] = []
  let pageToken: string | undefined
  for (let page = 0; page < MAX_THREAD_PAGES; page++) {
    try {
      const res = await client.listMessages({
        containerId: threadId,
        containerIdType: 'thread',
        pageSize: 50,
        pageToken
      })
      all.push(...res.items)
      if (!res.hasMore || !res.pageToken || all.length >= MAX_THREAD_MESSAGES) {
        break
      }
      pageToken = res.pageToken
    } catch (error) {
      console.warn('[orchestration-feishu] list thread messages failed', threadId, error)
      break
    }
  }
  return all
}

/** Fetch full Feishu thread context (root message + all replies + images) when mentioned inside a topic/thread. */
export async function fetchFeishuThreadContext(
  client: LarkRestClient,
  event: Pick<LarkInboundMessageEvent, 'messageId' | 'threadId' | 'rootId' | 'parentId'>,
  remainingImageSlots: number,
  deps: ThreadContextDeps,
  botOpenId?: string
): Promise<{
  label: string
  text: string
  attachments: RichAttachment[]
  rootMessageId?: string
} | null> {
  let threadId = event.threadId
  let rootRecord: LarkListedMessage | null = null
  if (event.rootId && event.rootId !== event.messageId) {
    const fetchedRoot = await fetchSingleMessageRecord(client, event.rootId)
    if (fetchedRoot) {
      rootRecord = fetchedRoot.message
      threadId = threadId || fetchedRoot.message.threadId
    }
  }
  if (!threadId) {
    return null
  }

  const listed = await listAllThreadMessages(client, threadId)
  const byId = new Map<string, LarkListedMessage>()
  if (rootRecord) {
    byId.set(rootRecord.messageId, rootRecord)
  }
  for (const item of listed) {
    byId.set(item.messageId, item)
  }
  byId.delete(event.messageId)
  if (byId.size === 0) {
    return null
  }

  const ordered = [...byId.values()]
    .sort((a, b) => Number(a.createTime ?? 0) - Number(b.createTime ?? 0))
    .slice(-MAX_THREAD_MESSAGES)

  const lines: string[] = []
  const attachments: RichAttachment[] = []
  const rootId = event.rootId ?? ordered[0]?.messageId

  for (const msg of ordered) {
    const body = msg.bodyContent ?? ''
    const isOwnBot =
      msg.senderType === 'app' && Boolean(botOpenId && msg.senderId && msg.senderId === botOpenId)
    let text = ''
    let msgAttachments: RichAttachment[] = []
    const budget = remainingImageSlots - attachments.length

    if (msg.msgType === 'merge_forward') {
      const expanded = await deps.expandMergeForward(
        client,
        msg.messageId,
        Math.max(0, budget),
        botOpenId
      )
      text = expanded.text || '[合并转发记录]'
      msgAttachments = expanded.attachments
    } else {
      text = deps.extractRecordText(msg.msgType, body, botOpenId)
      const keys = collectFeishuImageKeys(msg.msgType, body)
      if (keys.length > 0 && budget > 0) {
        msgAttachments = await deps.downloadImages(client, msg.messageId, keys, budget)
      }
    }
    if (isOwnBot && BOT_RECEIPT_PREFIX_RE.test(text)) {
      continue
    }
    if (!text && msgAttachments.length === 0) {
      continue
    }
    attachments.push(...msgAttachments)
    const roleTag = msg.messageId === rootId ? '[话题主楼]' : '[话题回复]'
    const imgNote = msgAttachments.length > 0 ? ` (附 ${msgAttachments.length} 张图)` : ''
    lines.push(`${roleTag} ${text || '[图片]'}${imgNote}`)
  }

  if (lines.length === 0 && attachments.length === 0) {
    return null
  }
  return {
    label: '完整话题记录',
    text: lines.join('\n'),
    attachments,
    rootMessageId: rootId
  }
}
