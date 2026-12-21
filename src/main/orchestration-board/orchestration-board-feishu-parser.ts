import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RichAttachment } from '../../shared/orchestration-board/orchestration-board-types'
import { asLarkRecord, asLarkString } from '../lark/lark-http-transport'
import { extractLarkMessageText } from '../lark/lark-message-text'
import type { LarkRestClient } from '../lark/lark-rest-client'
import type { LarkInboundMessageEvent } from '../lark/lark-ws-events'
import {
  collectFeishuImageKeys,
  extractInteractiveCardText
} from './orchestration-board-feishu-policy'
import { fetchFeishuThreadContext } from './orchestration-board-feishu-thread'
import { boardAttachmentsDir } from './orchestration-board-store'

export type ParsedFeishuInbound = {
  title: string
  body: string
  attachments: RichAttachment[]
  directMikuRequested: boolean
  stagingOnlyRequested: boolean
  isPureForward: boolean
  quotedMessageId?: string
}

const MAX_FEISHU_ATTACHMENTS = 6

function stripSimpleHtmlTags(raw: string): string {
  return raw
    .replace(/<\/?(?:p|div|br)\s*\/?>/gi, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function downloadFeishuImages(
  client: LarkRestClient,
  messageId: string,
  imageKeys: readonly string[],
  limit = MAX_FEISHU_ATTACHMENTS
): Promise<RichAttachment[]> {
  const results: RichAttachment[] = []
  if (imageKeys.length === 0 || limit <= 0) {
    return results
  }
  await mkdir(boardAttachmentsDir(), { recursive: true })
  for (const imageKey of imageKeys.slice(0, limit)) {
    try {
      const { bytes, contentType } = await client.downloadMessageResource({
        messageId,
        fileKey: imageKey,
        type: 'image',
        maxBytes: 8 * 1024 * 1024
      })
      if (bytes.byteLength === 0 || bytes.byteLength > 8 * 1024 * 1024) {
        continue
      }
      const mime = contentType || 'image/png'
      const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
      const id = `fimg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const path = join(boardAttachmentsDir(), `${id}.${ext}`)
      await writeFile(path, bytes)
      results.push({
        id,
        kind: 'image',
        name: `feishu-${imageKey.slice(0, 8)}.${ext}`,
        mimeType: mime,
        path,
        ...(bytes.byteLength <= 384 * 1024
          ? { previewDataUrl: `data:${mime};base64,${bytes.toString('base64')}` }
          : {}),
        sizeBytes: bytes.byteLength
      })
    } catch (error) {
      console.warn('[orchestration-feishu] failed to download image attachment', {
        messageId,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return results
}

function extractRecordText(msgType: string, bodyContent: string, botOpenId?: string): string {
  if (msgType === 'interactive') {
    return extractInteractiveCardText(bodyContent)
  }
  return stripSimpleHtmlTags(extractLarkMessageText(msgType, bodyContent, [], botOpenId) ?? '')
}

async function expandMessageItems(
  client: LarkRestClient,
  rootMessageId: string,
  items: readonly unknown[],
  remainingImageSlots: number,
  botOpenId?: string
): Promise<{ text: string; attachments: RichAttachment[] }> {
  const children = items
    .map((item) => asLarkRecord(item))
    .filter((rec): rec is NonNullable<typeof rec> => {
      const childId = asLarkString(rec?.message_id)
      return Boolean(rec && childId && childId !== rootMessageId)
    })
    .sort((a, b) => {
      const ta = Number(asLarkString(a.create_time) ?? 0)
      const tb = Number(asLarkString(b.create_time) ?? 0)
      return ta - tb
    })

  const lines: string[] = []
  const attachments: RichAttachment[] = []
  for (const rec of children.slice(0, 30)) {
    const childId = asLarkString(rec.message_id)
    const childType = asLarkString(rec.msg_type) ?? 'text'
    const childBody = asLarkString(asLarkRecord(rec.body)?.content) ?? ''
    if (!childId) {
      continue
    }
    if (childType === 'merge_forward') {
      lines.push('[嵌套合并转发记录]')
      continue
    }
    const extracted = extractRecordText(childType, childBody, botOpenId)
    if (extracted) {
      lines.push(extracted)
    }
    const keys = collectFeishuImageKeys(childType, childBody)
    const budget = remainingImageSlots - attachments.length
    if (keys.length > 0 && budget > 0) {
      attachments.push(...(await downloadFeishuImages(client, childId, keys, budget)))
    }
  }
  return { text: lines.join('\n').trim(), attachments }
}

async function expandMergeForward(
  client: LarkRestClient,
  messageId: string,
  remainingImageSlots = MAX_FEISHU_ATTACHMENTS,
  botOpenId?: string
): Promise<{ text: string; attachments: RichAttachment[] }> {
  try {
    const raw = await client.authedGet(`/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`)
    const items = Array.isArray(asLarkRecord(raw.data)?.items)
      ? (asLarkRecord(raw.data)?.items as unknown[])
      : []
    return await expandMessageItems(client, messageId, items, remainingImageSlots, botOpenId)
  } catch (error) {
    console.warn('[orchestration-feishu] expand merge_forward failed', messageId, error)
    return { text: '', attachments: [] }
  }
}

async function fetchQuotedMessageContext(
  client: LarkRestClient,
  parentId: string,
  remainingImageSlots: number,
  botOpenId?: string
): Promise<{ label: string; text: string; attachments: RichAttachment[] } | null> {
  try {
    const raw = await client.authedGet(`/open-apis/im/v1/messages/${encodeURIComponent(parentId)}`)
    const items = Array.isArray(asLarkRecord(raw.data)?.items)
      ? (asLarkRecord(raw.data)?.items as unknown[])
      : []
    if (items.length === 0) {
      return null
    }
    const root =
      items
        .map((item) => asLarkRecord(item))
        .find((rec) => asLarkString(rec?.message_id) === parentId) ?? asLarkRecord(items[0])
    if (!root) {
      return null
    }
    const parentType = asLarkString(root.msg_type) ?? 'text'
    const parentBody = asLarkString(asLarkRecord(root.body)?.content) ?? ''
    if (parentType === 'merge_forward') {
      const expanded = await expandMessageItems(
        client,
        parentId,
        items,
        remainingImageSlots,
        botOpenId
      )
      return {
        label: '引用合并转发记录',
        text: expanded.text || '[合并转发记录]',
        attachments: expanded.attachments
      }
    }
    const text = extractRecordText(parentType, parentBody, botOpenId)
    const keys = collectFeishuImageKeys(parentType, parentBody)
    const attachments =
      keys.length > 0 && remainingImageSlots > 0
        ? await downloadFeishuImages(client, parentId, keys, remainingImageSlots)
        : []
    if (!text && attachments.length === 0) {
      return null
    }
    return { label: '引用原消息', text: text || `[${parentType} 附件]`, attachments }
  } catch (error) {
    console.warn('[orchestration-feishu] fetch quoted parent failed', parentId, error)
    return null
  }
}

export async function parseFeishuInboundEvent(
  client: LarkRestClient,
  event: LarkInboundMessageEvent,
  botOpenId?: string
): Promise<ParsedFeishuInbound | null> {
  let text = ''
  const attachments: RichAttachment[] = []
  const isPureForward = event.msgType === 'merge_forward' && !event.parentId

  if (event.msgType === 'merge_forward') {
    const expanded = await expandMergeForward(
      client,
      event.messageId,
      MAX_FEISHU_ATTACHMENTS,
      botOpenId
    )
    text = expanded.text || '[合并转发记录]'
    attachments.push(...expanded.attachments)
  } else if (event.msgType === 'interactive') {
    text = extractInteractiveCardText(event.content) || '[飞书卡片]'
  } else {
    text = stripSimpleHtmlTags(
      extractLarkMessageText(event.msgType, event.content, event.mentions, botOpenId) ?? ''
    )
    const keys = collectFeishuImageKeys(event.msgType, event.content)
    if (keys.length > 0) {
      attachments.push(
        ...(await downloadFeishuImages(client, event.messageId, keys, MAX_FEISHU_ATTACHMENTS))
      )
    }
  }

  let quotedMessageId: string | undefined
  let body = text
  const hasThread = Boolean(
    event.threadId || (event.chatType !== 'p2p' && event.rootId && event.rootId !== event.messageId)
  )
  if (hasThread) {
    const threadCtx = await fetchFeishuThreadContext(
      client,
      event,
      MAX_FEISHU_ATTACHMENTS - attachments.length,
      {
        extractRecordText,
        downloadImages: downloadFeishuImages,
        expandMergeForward
      },
      botOpenId
    )
    if (threadCtx) {
      quotedMessageId = threadCtx.rootMessageId ?? event.rootId ?? event.parentId
      attachments.push(...threadCtx.attachments)
      body = text ? `${text}\n\n[${threadCtx.label}]\n${threadCtx.text}` : threadCtx.text
    }
  }
  if (!quotedMessageId && event.parentId && event.parentId !== event.messageId) {
    const quoted = await fetchQuotedMessageContext(
      client,
      event.parentId,
      MAX_FEISHU_ATTACHMENTS - attachments.length,
      botOpenId
    )
    if (quoted) {
      quotedMessageId = event.parentId
      attachments.push(...quoted.attachments)
      body = text ? `${text}\n\n[${quoted.label}]\n${quoted.text}` : quoted.text
    }
  }

  if (!body && attachments.length === 0) {
    return null
  }
  const directMikuRequested = /直派|直接执行|直接派|@miku\s+直派/i.test(text || body)
  const stagingOnlyRequested = /存待办|先暂存|进收件箱|仅暂存/i.test(text)
  const firstLine = (
    (text || body).split('\n').find((line) => line.trim()) || '飞书消息附件'
  ).trim()
  return {
    title: firstLine.slice(0, 32),
    body: body || `收到 ${attachments.length} 张飞书截图`,
    attachments,
    directMikuRequested,
    stagingOnlyRequested,
    isPureForward,
    ...(quotedMessageId ? { quotedMessageId } : {})
  }
}
