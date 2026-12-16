import type {
  FeishuMessageOrigin,
  MikuDispatchResult,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import { LarkApiError, type LarkRestClient } from '../lark/lark-rest-client'
import {
  formatMikuDispatchFeishuReply,
  formatStagingFeishuReply
} from './orchestration-board-feishu-policy'

const isReplyInThreadRejection = (error: unknown): boolean =>
  error instanceof LarkApiError &&
  error.httpStatus >= 400 &&
  error.httpStatus < 500 &&
  error.httpStatus !== 401 &&
  error.httpStatus !== 429

export async function replyToFeishuOriginWithClient(
  client: Pick<LarkRestClient, 'replyMessage'>,
  origin: FeishuMessageOrigin,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const preferThread = origin.chatType !== 'p2p'
  const send = (replyInThread: boolean) =>
    client.replyMessage({
      messageId: origin.messageId,
      msgType: 'text',
      content: { text },
      replyInThread
    })
  try {
    await send(preferThread)
    return { ok: true }
  } catch (error) {
    if (preferThread && isReplyInThreadRejection(error)) {
      try {
        await send(false)
        return { ok: true }
      } catch (fallbackError) {
        return {
          ok: false,
          error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
        }
      }
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export const FEISHU_TOP_LEVEL_COALESCE_MS = 30_000
export const FEISHU_REPLY_FLUSH_MS = 5_000

export type PendingFeishuEntry = {
  chatId: string
  route: 'staging' | 'miku'
  card: StagingCard
  feishuOrigin: FeishuMessageOrigin
  messageIds: Set<string>
  meta: { chatType: string; isPureForward: boolean; suggestedRequirementName?: string | null }
  timer: ReturnType<typeof setTimeout>
}

export type FeishuCoalesceFlushPayload = {
  route: 'staging' | 'miku'
  card: StagingCard
  feishuOrigin: FeishuMessageOrigin
  meta: { chatType: string; isPureForward: boolean; suggestedRequirementName?: string | null }
}

/**
 * Per-chat debounce window for p2p Feishu inbound messages:
 * holds a fresh top-level message for 30s so a quick quote/reply or follow-up screenshot merges into
 * one single task before Miku dispatches it, then flushes 5s after the quote/reply arrives.
 */
export class FeishuInboundCoalescer {
  private readonly pendingByChat = new Map<string, PendingFeishuEntry>()
  private readonly topLevelDelayMs: number
  private readonly replyFlushDelayMs: number
  private readonly onFlush: (payload: FeishuCoalesceFlushPayload) => Promise<void>

  constructor(options: {
    topLevelDelayMs?: number
    replyFlushDelayMs?: number
    onFlush: (payload: FeishuCoalesceFlushPayload) => Promise<void>
  }) {
    this.topLevelDelayMs = options.topLevelDelayMs ?? FEISHU_TOP_LEVEL_COALESCE_MS
    this.replyFlushDelayMs = options.replyFlushDelayMs ?? FEISHU_REPLY_FLUSH_MS
    this.onFlush = options.onFlush
  }

  getPending(chatId: string): PendingFeishuEntry | undefined {
    return this.pendingByChat.get(chatId)
  }

  /** Returns the pending entry when an incoming message quotes it or continues the same p2p burst. */
  matchPendingForCoalesce(
    chatId: string,
    parentIds: readonly string[]
  ): { entry: PendingFeishuEntry; isExplicitQuote: boolean } | null {
    const entry = this.pendingByChat.get(chatId)
    if (!entry) {
      return null
    }
    if (parentIds.length > 0) {
      const quotesPending = parentIds.some((id) => entry.messageIds.has(id))
      return quotesPending ? { entry, isExplicitQuote: true } : null
    }
    return { entry, isExplicitQuote: false }
  }

  schedule(input: {
    chatId: string
    route: 'staging' | 'miku'
    card: StagingCard
    feishuOrigin: FeishuMessageOrigin
    meta: { chatType: string; isPureForward: boolean; suggestedRequirementName?: string | null }
    messageIds?: Iterable<string>
    delayKind: 'top_level' | 'reply' | 'immediate'
  }): void {
    const existing = this.pendingByChat.get(input.chatId)
    if (existing) {
      clearTimeout(existing.timer)
      this.pendingByChat.delete(input.chatId)
    }
    if (input.delayKind === 'immediate') {
      void this.onFlush({
        route: input.route,
        card: input.card,
        feishuOrigin: input.feishuOrigin,
        meta: input.meta
      })
      return
    }
    const ids = new Set<string>(existing?.messageIds ?? [])
    ids.add(input.feishuOrigin.messageId)
    if (input.messageIds) {
      for (const id of input.messageIds) {
        if (id) {
          ids.add(id)
        }
      }
    }
    const delayMs = input.delayKind === 'reply' ? this.replyFlushDelayMs : this.topLevelDelayMs
    const timer = setTimeout(() => {
      const current = this.pendingByChat.get(input.chatId)
      if (!current || current.timer !== timer) {
        return
      }
      this.pendingByChat.delete(input.chatId)
      void this.onFlush({
        route: current.route,
        card: current.card,
        feishuOrigin: current.feishuOrigin,
        meta: current.meta
      })
    }, delayMs)
    timer.unref?.()
    this.pendingByChat.set(input.chatId, {
      chatId: input.chatId,
      route: input.route,
      card: input.card,
      feishuOrigin: input.feishuOrigin,
      messageIds: ids,
      meta: input.meta,
      timer
    })
  }

  async flushNow(chatId: string): Promise<void> {
    const existing = this.pendingByChat.get(chatId)
    if (!existing) {
      return
    }
    clearTimeout(existing.timer)
    this.pendingByChat.delete(chatId)
    await this.onFlush({
      route: existing.route,
      card: existing.card,
      feishuOrigin: existing.feishuOrigin,
      meta: existing.meta
    })
  }

  clear(): void {
    for (const entry of this.pendingByChat.values()) {
      clearTimeout(entry.timer)
    }
    this.pendingByChat.clear()
  }
}
export async function deliverFeishuInboundReceipt(deps: {
  route: 'staging' | 'miku'
  card: StagingCard
  feishuOrigin: FeishuMessageOrigin
  meta: { chatType: string; isPureForward: boolean; suggestedRequirementName?: string | null }
  dispatchToMiku: (card: StagingCard) => Promise<MikuDispatchResult>
  replyToOrigin: (
    origin: FeishuMessageOrigin,
    text: string
  ) => Promise<{ ok: boolean; error?: string }>
}): Promise<void> {
  if (deps.route === 'staging') {
    const res = await deps.replyToOrigin(deps.feishuOrigin, formatStagingFeishuReply(deps.meta))
    if (!res.ok) {
      console.warn('[orchestration-feishu] staging receipt failed', res.error)
    }
    return
  }
  try {
    const dispatchResult = await deps.dispatchToMiku(deps.card)
    const res = await deps.replyToOrigin(
      deps.feishuOrigin,
      formatMikuDispatchFeishuReply(dispatchResult)
    )
    if (!res.ok) {
      console.warn('[orchestration-feishu] dispatch receipt failed', res.error)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('[orchestration-feishu] dispatchStagingCardToMiku failed', message)
    await deps.replyToOrigin(
      deps.feishuOrigin,
      `已收到并暂存待办，但 Miku 调度异常（${message}），请在 Orca 看板处理。`
    )
  }
}
