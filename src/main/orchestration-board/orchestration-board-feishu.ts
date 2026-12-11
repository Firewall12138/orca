import { larkEndpoints, type LarkRegion } from '../../shared/connector-bot-lark-contract'
import type {
  FeishuBridgeSettings,
  FeishuMessageOrigin,
  FeishuQrPollResult,
  FeishuQrStartResult,
  OrchestrationBoardState,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  beginLarkRegistration,
  pollLarkRegistration,
  type LarkRegistrationSession
} from '../lark/lark-register-client'
import { LarkRestClient } from '../lark/lark-rest-client'
import { LarkWsClient } from '../lark/lark-ws-client'
import { decodeInboundMessageEvent, type LarkInboundMessageEvent } from '../lark/lark-ws-events'
import { parseFeishuInboundEvent } from './orchestration-board-feishu-parser'
import {
  readEncryptedFeishuSecret,
  writeEncryptedFeishuSecret
} from './orchestration-board-feishu-secrets'
import { suggestRequirementForStagingCard } from './orchestration-board-handoff'
import { orchestrationBoardStore } from './orchestration-board-store'

class OrchestrationFeishuBridge {
  private wsClient: LarkWsClient | null = null
  private restClient: LarkRestClient | null = null
  private readonly qrSessions = new Map<string, LarkRegistrationSession>()
  private readonly seenMessageIds = new Set<string>()

  async startIfEnabled(): Promise<void> {
    const state = await orchestrationBoardStore.getState()
    if (state.feishu.enabled && state.feishu.appId) {
      await this.connectCurrent()
    }
  }

  async startQrRegistration(region: LarkRegion, botName: string): Promise<FeishuQrStartResult> {
    const session = await beginLarkRegistration({
      region,
      botName: botName.trim() || 'Miku Orca'
    })
    const sessionId = `fqr-${Date.now().toString(36)}`
    this.qrSessions.set(sessionId, session)
    const { default: QRCode } = await import('qrcode')
    const svg = await QRCode.toString(session.verificationUriComplete, {
      type: 'svg',
      margin: 1,
      width: 180
    })
    const qrSvgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    return {
      sessionId,
      verificationUriComplete: session.verificationUriComplete,
      qrSvgDataUrl,
      expiresAt: session.expiresAt,
      intervalSec: session.intervalSec
    }
  }

  async pollQrRegistration(sessionId: string): Promise<FeishuQrPollResult> {
    const session = this.qrSessions.get(sessionId)
    if (!session) {
      return { status: 'expired', message: '二维码会话已失效，请重新生成' }
    }
    const polled = await pollLarkRegistration(session)
    if (polled.status === 'domain_switched') {
      this.qrSessions.set(sessionId, { ...session, region: polled.region })
      return { status: 'pending', nextIntervalSec: polled.nextIntervalSec }
    }
    if (polled.status === 'pending') {
      return { status: 'pending', nextIntervalSec: polled.nextIntervalSec }
    }
    this.qrSessions.delete(sessionId)
    if (polled.status === 'completed') {
      await writeEncryptedFeishuSecret(polled.clientSecret)
      const rest = new LarkRestClient({
        appId: polled.clientId,
        appSecret: polled.clientSecret,
        region: polled.region
      })
      const botInfo = await rest.getBotInfo().catch(() => null)
      await orchestrationBoardStore.mutate((prev) => ({
        ...prev,
        feishu: {
          ...prev.feishu,
          enabled: true,
          region: polled.region,
          appId: polled.clientId,
          hasSecret: true,
          botName: botInfo?.appName || prev.feishu.botName || 'Miku',
          botOpenId: botInfo?.openId || prev.feishu.botOpenId,
          allowedSenderOpenIds:
            polled.ownerOpenId && !prev.feishu.allowedSenderOpenIds.includes(polled.ownerOpenId)
              ? [...prev.feishu.allowedSenderOpenIds, polled.ownerOpenId]
              : prev.feishu.allowedSenderOpenIds,
          lastError: null
        }
      }))
      await this.connectCurrent()
      return { status: 'completed', appId: polled.clientId, botName: botInfo?.appName || 'Miku' }
    }
    return { status: polled.status, message: 'message' in polled ? polled.message : undefined }
  }

  async saveConfig(input: {
    enabled: boolean
    region: LarkRegion
    appId: string
    appSecret?: string
    defaultRoute: 'staging' | 'miku'
    allowedChatIds: string[]
    allowedSenderOpenIds: string[]
  }): Promise<OrchestrationBoardState> {
    if (input.appSecret?.trim()) {
      await writeEncryptedFeishuSecret(input.appSecret.trim())
    }
    const hasSecret = Boolean(await readEncryptedFeishuSecret())
    const next = await orchestrationBoardStore.mutate((prev) => ({
      ...prev,
      feishu: {
        ...prev.feishu,
        enabled: input.enabled,
        region: input.region,
        appId: input.appId.trim(),
        hasSecret,
        defaultRoute: input.defaultRoute,
        allowedChatIds: input.allowedChatIds,
        allowedSenderOpenIds: input.allowedSenderOpenIds,
        lastError: null
      }
    }))
    await (next.feishu.enabled && next.feishu.appId && hasSecret
      ? this.connectCurrent()
      : this.disconnect())
    return orchestrationBoardStore.getState()
  }

  async disconnect(): Promise<void> {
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
    try {
      await this.restClient.replyMessage({
        messageId: origin.messageId,
        msgType: 'text',
        content: { text },
        replyInThread: true
      })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  private async handleInbound(event: LarkInboundMessageEvent): Promise<void> {
    if (event.senderType !== 'user' || this.seenMessageIds.has(event.messageId)) {
      return
    }
    this.seenMessageIds.add(event.messageId)
    if (this.seenMessageIds.size > 500) {
      this.seenMessageIds.clear()
    }
    const state = await orchestrationBoardStore.getState()
    const { allowedChatIds, allowedSenderOpenIds, botOpenId, defaultRoute } = state.feishu
    if (allowedChatIds.length > 0 && !allowedChatIds.includes(event.chatId)) {
      return
    }
    if (allowedSenderOpenIds.length > 0 && !allowedSenderOpenIds.includes(event.senderOpenId)) {
      return
    }
    if (!this.restClient) {
      return
    }
    const parsed = await parseFeishuInboundEvent(this.restClient, event, botOpenId || undefined)
    if (!parsed) {
      return
    }
    const now = Date.now()
    const suggestion = suggestRequirementForStagingCard(
      { title: parsed.title, body: parsed.body },
      state.requirements
    )
    const route: 'staging' | 'miku' =
      parsed.directMikuRequested || defaultRoute === 'miku' ? 'miku' : 'staging'
    const card: StagingCard = {
      id: `stg-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: parsed.title,
      body: parsed.body,
      attachments: parsed.attachments,
      source: 'feishu',
      requirementId: null,
      suggestion,
      classifying: false,
      feishuOrigin: {
        appId: event.appId,
        chatId: event.chatId,
        messageId: event.messageId,
        threadId: event.threadId,
        rootId: event.rootId,
        senderOpenId: event.senderOpenId
      },
      createdAt: now
    }
    await orchestrationBoardStore.mutate((prev) => ({
      ...prev,
      stagingCards: [card, ...prev.stagingCards],
      feishu: {
        ...prev.feishu,
        recentInbound: [
          {
            id: card.id,
            messageId: event.messageId,
            chatId: event.chatId,
            senderOpenId: event.senderOpenId,
            preview: parsed.title,
            routedTo: route,
            receivedAt: now
          },
          ...prev.feishu.recentInbound
        ].slice(0, 20)
      }
    }))
    void this.restClient.addReaction(event.messageId, 'EYES').catch(() => undefined)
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
