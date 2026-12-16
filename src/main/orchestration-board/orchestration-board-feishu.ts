import { larkEndpoints, type LarkRegion } from '../../shared/connector-bot-lark-contract'
import type {
  FeishuBridgeSettings,
  FeishuMessageOrigin,
  FeishuQrPollResult,
  FeishuQrStartResult,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import type { LarkRegistrationSession } from '../lark/lark-register-client'
import { LarkRestClient } from '../lark/lark-rest-client'
import { LarkWsClient } from '../lark/lark-ws-client'
import { decodeInboundMessageEvent, type LarkInboundMessageEvent } from '../lark/lark-ws-events'
import { parseFeishuInboundEvent } from './orchestration-board-feishu-parser'
import {
  deliverFeishuInboundReceipt,
  FeishuInboundCoalescer,
  type FeishuCoalesceFlushPayload
} from './orchestration-board-feishu-coalesce'
import {
  appendInboundCardToBoardState,
  buildInboundFeishuStagingCard,
  collectFeishuParentIds,
  findAbsorbedFeishuStagingCard,
  isFeishuInboundAllowed,
  isFeishuForwardAlreadyHandled,
  mergeUniqueFeishuAttachments,
  replyToFeishuOriginWithClient,
  resolveFeishuInboundRoute
} from './orchestration-board-feishu-policy'
import {
  pollFeishuQrRegistration,
  saveFeishuBridgeConfig,
  startFeishuQrRegistration
} from './orchestration-board-feishu-qr'
import { readEncryptedFeishuSecret } from './orchestration-board-feishu-secrets'
import { suggestRequirementForStagingCard } from './orchestration-board-handoff'
import { dispatchStagingCardToMiku } from './orchestration-board-miku-routes'
import { orchestrationBoardStore } from './orchestration-board-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

class OrchestrationFeishuBridge {
  private wsClient: LarkWsClient | null = null
  private restClient: LarkRestClient | null = null
  private runtime: OrcaRuntimeService | undefined
  private readonly qrSessions = new Map<string, LarkRegistrationSession>()
  private readonly seenMessageIds = new Set<string>()
  private readonly chatChains = new Map<string, Promise<void>>()
  private readonly coalescer = new FeishuInboundCoalescer({
    onFlush: (payload) => this.flushCoalescedInbound(payload)
  })

  setRuntime(runtime?: OrcaRuntimeService): void {
    this.runtime = runtime
  }

  async startIfEnabled(): Promise<void> {
    const state = await orchestrationBoardStore.getState()
    if (state.feishu.enabled && state.feishu.appId) {
      await this.connectCurrent()
    }
  }

  startQrRegistration(region: LarkRegion, botName: string): Promise<FeishuQrStartResult> {
    return startFeishuQrRegistration(this.qrSessions, region, botName)
  }

  pollQrRegistration(sessionId: string): Promise<FeishuQrPollResult> {
    return pollFeishuQrRegistration(this.qrSessions, sessionId, () => this.connectCurrent())
  }

  saveConfig(input: {
    enabled: boolean
    region: LarkRegion
    appId: string
    appSecret?: string
    defaultRoute: 'staging' | 'miku'
    allowedChatIds: string[]
    allowedSenderOpenIds: string[]
  }): Promise<OrchestrationBoardState> {
    return saveFeishuBridgeConfig(input, {
      connect: () => this.connectCurrent(),
      disconnect: () => this.disconnect()
    })
  }

  async disconnect(): Promise<void> {
    this.coalescer.clear()
    this.wsClient?.close()
    this.wsClient = null
    this.restClient = null
    await this.updateWsState('disconnected', null)
  }

  async connectCurrent(): Promise<void> {
    this.wsClient?.close()
    this.wsClient = null
    const state = await orchestrationBoardStore.getState()
    const secret = await readEncryptedFeishuSecret()
    if (!state.feishu.enabled || !state.feishu.appId || !secret) {
      await this.updateWsState('disconnected', null)
      return
    }
    const region = state.feishu.region
    const rest = new LarkRestClient({ appId: state.feishu.appId, appSecret: secret, region })
    this.restClient = rest
    const botInfo = await rest.getBotInfo().catch(() => null)
    if (botInfo?.openId) {
      await orchestrationBoardStore.mutate((prev) => ({
        ...prev,
        feishu: {
          ...prev.feishu,
          botName: botInfo.appName || prev.feishu.botName,
          botOpenId: botInfo.openId
        }
      }))
    }
    await this.updateWsState('connecting', null)
    const ws = new LarkWsClient({
      appId: state.feishu.appId,
      appSecret: secret,
      domain: larkEndpoints(region).openApiBaseUrl,
      onReady: () => void this.updateWsState('connected', null),
      onReconnecting: () => void this.updateWsState('reconnecting', null),
      onReconnected: () => void this.updateWsState('connected', null),
      onError: (err) => void this.updateWsState('error', err.message)
    })
    this.wsClient = ws
    ws.start({
      'im.message.receive_v1': (payload: unknown) => {
        const decoded = decodeInboundMessageEvent(state.feishu.appId, payload)
        if (decoded) {
          void this.handleInbound(decoded)
        }
      }
    })
  }

  async replyToOrigin(
    origin: FeishuMessageOrigin,
    text: string
  ): Promise<{ ok: boolean; error?: string }> {
    if (!this.restClient) {
      await this.connectCurrent()
    }
    if (!this.restClient) {
      return { ok: false, error: '飞书桥接未连接' }
    }
    return replyToFeishuOriginWithClient(this.restClient, origin, text)
  }

  private async handleInbound(event: LarkInboundMessageEvent): Promise<void> {
    if (event.senderType !== 'user' || this.seenMessageIds.has(event.messageId)) {
      return
    }
    this.seenMessageIds.add(event.messageId)
    if (this.seenMessageIds.size > 500) {
      this.seenMessageIds.clear()
    }
    // Serialize inbound messages per chat so forward + quick reply never race on staging absorption.
    const prev = this.chatChains.get(event.chatId) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(() => this.processInboundSerialized(event))
    this.chatChains.set(event.chatId, next)
    await next
  }

  private async processInboundSerialized(event: LarkInboundMessageEvent): Promise<void> {
    const state = await orchestrationBoardStore.getState()
    const { botOpenId } = state.feishu
    const access = isFeishuInboundAllowed(event, state.feishu)
    if (!access.allowed) {
      console.warn('[orchestration-feishu] inbound message rejected by allowlist', {
        reason: access.reason,
        chatId: event.chatId,
        chatType: event.chatType,
        messageId: event.messageId
      })
      return
    }
    if (!this.restClient) {
      return
    }
    const parsed = await parseFeishuInboundEvent(this.restClient, event, botOpenId || undefined)
    if (!parsed) {
      return
    }
    const latestState = await orchestrationBoardStore.getState()
    const route = resolveFeishuInboundRoute({
      chatType: event.chatType,
      defaultRoute: latestState.feishu.defaultRoute,
      parsed
    })
    if (route === 'staging' && isFeishuForwardAlreadyHandled(latestState, event.messageId)) {
      void this.restClient.addReaction(event.messageId, 'EYES').catch(() => undefined)
      return
    }
    const parentRefs = {
      quotedMessageId: parsed.quotedMessageId,
      parentId: event.parentId,
      rootId: event.rootId
    }
    const parentIdList = collectFeishuParentIds(parentRefs)
    const parentIdSet = new Set(parentIdList)
    const matchedPending =
      event.chatType === 'p2p'
        ? this.coalescer.matchPendingForCoalesce(event.chatId, parentIdList)
        : null
    if (event.chatType === 'p2p' && !matchedPending && this.coalescer.getPending(event.chatId)) {
      await this.coalescer.flushNow(event.chatId)
    }
    const absorbedStagingCard =
      matchedPending?.entry.card ??
      findAbsorbedFeishuStagingCard(latestState.stagingCards, parentRefs)
    const resolvedBody =
      !parsed.quotedMessageId && absorbedStagingCard?.body
        ? `${parsed.body}\n\n[引用原消息]\n${absorbedStagingCard.body}`
        : parsed.body
    const mergedAttachments = absorbedStagingCard
      ? mergeUniqueFeishuAttachments(parsed.attachments, absorbedStagingCard.attachments)
      : parsed.attachments
    const now = Date.now()
    const suggestion = suggestRequirementForStagingCard(
      { title: parsed.title, body: resolvedBody },
      latestState.requirements
    )
    const feishuOrigin: FeishuMessageOrigin = {
      appId: event.appId,
      chatId: event.chatId,
      chatType: event.chatType,
      messageId: event.messageId,
      threadId: event.threadId,
      rootId: event.rootId,
      senderOpenId: event.senderOpenId
    }
    const card = buildInboundFeishuStagingCard({
      now,
      title: parsed.title,
      body: resolvedBody,
      attachments: mergedAttachments,
      route,
      feishuOrigin,
      suggestion,
      absorbed: absorbedStagingCard
    })
    await orchestrationBoardStore.mutate((prev) =>
      appendInboundCardToBoardState(prev, {
        card,
        route,
        absorbedId: absorbedStagingCard?.id,
        parentIdSet,
        now
      })
    )
    void this.restClient.addReaction(event.messageId, 'EYES').catch(() => undefined)
    const meta = {
      chatType: event.chatType,
      isPureForward: parsed.isPureForward,
      suggestedRequirementName: card.suggestion?.requirementName
    }
    const urgentImmediate = /立即执行|马上执行|立刻执行|直派/i.test(parsed.body)
    if (event.chatType === 'p2p' && !urgentImmediate) {
      const delayKind = matchedPending || parentIdList.length > 0 ? 'reply' : 'top_level'
      this.coalescer.schedule({
        chatId: event.chatId,
        route,
        card,
        feishuOrigin,
        meta,
        messageIds: parentIdList,
        delayKind
      })
      return
    }
    await deliverFeishuInboundReceipt({
      route,
      card,
      feishuOrigin,
      meta,
      dispatchToMiku: (c) => dispatchStagingCardToMiku(this.runtime, c),
      replyToOrigin: (origin, text) => this.replyToOrigin(origin, text)
    })
  }

  private async flushCoalescedInbound(payload: FeishuCoalesceFlushPayload): Promise<void> {
    const latest = await orchestrationBoardStore.getState()
    const stillPending = latest.stagingCards.find((item) => item.id === payload.card.id)
    if (!stillPending) {
      return
    }
    await deliverFeishuInboundReceipt({
      route: payload.route,
      card: stillPending,
      feishuOrigin: payload.feishuOrigin,
      meta: payload.meta,
      dispatchToMiku: (c) => dispatchStagingCardToMiku(this.runtime, c),
      replyToOrigin: (origin, text) => this.replyToOrigin(origin, text)
    })
  }

  private async updateWsState(
    wsState: FeishuBridgeSettings['wsState'],
    lastError: string | null
  ): Promise<void> {
    await orchestrationBoardStore.mutate((prev) => ({
      ...prev,
      feishu: { ...prev.feishu, wsState, lastError }
    }))
  }
}

export const orchestrationFeishuBridge = new OrchestrationFeishuBridge()
