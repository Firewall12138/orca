import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RichAttachment } from '../../shared/orchestration-board/orchestration-board-types'
import { asLarkRecord, asLarkString } from '../lark/lark-http-transport'
import { extractLarkMessageText } from '../lark/lark-message-text'
import type { LarkRestClient } from '../lark/lark-rest-client'
import type { LarkInboundMessageEvent } from '../lark/lark-ws-events'
import { boardAttachmentsDir } from './orchestration-board-store'

export type ParsedFeishuInbound = {
  title: string
  body: string
  attachments: RichAttachment[]
  directMikuRequested: boolean
}

function extractInteractiveCardText(content: string): string {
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
        for (const item of node) {
          walk(item)
        }
        return
      }
      const rec = asLarkRecord(node)
      if (!rec) {
        return
      }
      const text = asLarkString(rec.text) ?? asLarkString(rec.content)
      if (text && text.trim()) {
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

function collectImageKeys(msgType: string, content: string): string[] {
  const keys: string[] = []
  try {
    const parsed = asLarkRecord(JSON.parse(content))
    if (!parsed) {
      return keys
    }
    if (msgType === 'image') {
      const key = asLarkString(parsed.image_key)
      if (key) {
        keys.push(key)
      }
      return keys
    }
    if (msgType === 'post' && Array.isArray(parsed.content)) {
      for (const row of parsed.content) {
        if (!Array.isArray(row)) {
          continue
        }
        for (const node of row) {
          const rec = asLarkRecord(node)
          if (rec?.tag === 'img') {
            const key = asLarkString(rec.image_key)
            if (key) {
              keys.push(key)
            }
          }
        }
      }
    }
  } catch {
    // Ignore malformed payloads.
  }
  return keys
}

async function downloadFeishuImages(
  client: LarkRestClient,
  messageId: string,
  imageKeys: readonly string[]
): Promise<RichAttachment[]> {
  const results: RichAttachment[] = []
  if (imageKeys.length === 0) {
    return results
  }
  await mkdir(boardAttachmentsDir(), { recursive: true })
  for (const imageKey of imageKeys.slice(0, 4)) {
    try {
      const { bytes, contentType } = await client.downloadMessageResource({
        messageId,
        fileKey: imageKey,
        type: 'image'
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
    } catch {
      // Resource permissions may be restricted; degrade gracefully without failing ingest.
    }
  }
  return results
}

async function expandMergeForward(
  client: LarkRestClient,
  messageId: string
): Promise<{ text: string; attachments: RichAttachment[] }> {
  try {
    const raw = await client.authedGet(`/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`)
    const items = Array.isArray(asLarkRecord(raw.data)?.items)
      ? (asLarkRecord(raw.data)?.items as unknown[])
      : []
    const lines: string[] = []
    const attachments: RichAttachment[] = []
    for (const item of items.slice(0, 20)) {
      const rec = asLarkRecord(item)
      const childId = asLarkString(rec?.message_id)
      const childType = asLarkString(rec?.msg_type) ?? 'text'
      const childBody = asLarkString(asLarkRecord(rec?.body)?.content) ?? ''
      if (!childId || childId === messageId) {
        continue
      }
      const extracted =
        childType === 'interactive'
          ? extractInteractiveCardText(childBody)
          : (extractLarkMessageText(childType, childBody, []) ?? '')
      if (extracted) {
        lines.push(extracted)
      }
      const keys = collectImageKeys(childType, childBody)
      if (keys.length > 0 && attachments.length < 4) {
        attachments.push(...(await downloadFeishuImages(client, childId, keys)))
      }
    }
    return { text: lines.join('\n').trim(), attachments }
  } catch {
    return { text: '', attachments: [] }
  }
}

export async function parseFeishuInboundEvent(
  client: LarkRestClient,
  event: LarkInboundMessageEvent,
  botOpenId?: string
): Promise<ParsedFeishuInbound | null> {
  let text = ''
  const attachments: RichAttachment[] = []

  if (event.msgType === 'merge_forward') {
    const expanded = await expandMergeForward(client, event.messageId)
    text = expanded.text || '[合并转发记录]'
    attachments.push(...expanded.attachments)
  } else if (event.msgType === 'interactive') {
    text = extractInteractiveCardText(event.content) || '[飞书卡片]'
  } else {
    text = extractLarkMessageText(event.msgType, event.content, event.mentions, botOpenId) ?? ''
    const keys = collectImageKeys(event.msgType, event.content)
    if (keys.length > 0) {
      attachments.push(...(await downloadFeishuImages(client, event.messageId, keys)))
    }
  }

  if (!text && attachments.length === 0) {
    return null
  }
  const directMikuRequested = /直派|直接执行|直接派|@miku\s+直派/i.test(text)
  const firstLine = (text.split('\n').find((line) => line.trim()) || '飞书消息附件').trim()
  return {
    title: firstLine.slice(0, 32),
    body: text || `收到 ${attachments.length} 张飞书截图`,
    attachments,
    directMikuRequested
  }
}
