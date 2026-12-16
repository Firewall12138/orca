import type { LarkRegion } from '../../shared/connector-bot-lark-contract'
import type {
  FeishuQrPollResult,
  FeishuQrStartResult,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  beginLarkRegistration,
  pollLarkRegistration,
  type LarkRegistrationSession
} from '../lark/lark-register-client'
import { LarkRestClient } from '../lark/lark-rest-client'
import {
  readEncryptedFeishuSecret,
  writeEncryptedFeishuSecret
} from './orchestration-board-feishu-secrets'
import { orchestrationBoardStore } from './orchestration-board-store'

export async function saveFeishuBridgeConfig(
  input: {
    enabled: boolean
    region: LarkRegion
    appId: string
    appSecret?: string
    defaultRoute: 'staging' | 'miku'
    allowedChatIds: string[]
    allowedSenderOpenIds: string[]
  },
  hooks: { connect: () => Promise<void>; disconnect: () => Promise<void> }
): Promise<OrchestrationBoardState> {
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
    ? hooks.connect()
    : hooks.disconnect())
  return orchestrationBoardStore.getState()
}

export async function startFeishuQrRegistration(
  sessions: Map<string, LarkRegistrationSession>,
  region: LarkRegion,
  botName: string
): Promise<FeishuQrStartResult> {
  const session = await beginLarkRegistration({
    region,
    botName: botName.trim() || 'Miku Orca'
  })
  const sessionId = `fqr-${Date.now().toString(36)}`
  sessions.set(sessionId, session)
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

export async function pollFeishuQrRegistration(
  sessions: Map<string, LarkRegistrationSession>,
  sessionId: string,
  onCompleted: () => Promise<void>
): Promise<FeishuQrPollResult> {
  const session = sessions.get(sessionId)
  if (!session) {
    return { status: 'expired', message: '二维码会话已失效，请重新生成' }
  }
  const polled = await pollLarkRegistration(session)
  if (polled.status === 'domain_switched') {
    sessions.set(sessionId, { ...session, region: polled.region })
    return { status: 'pending', nextIntervalSec: polled.nextIntervalSec }
  }
  if (polled.status === 'pending') {
    return { status: 'pending', nextIntervalSec: polled.nextIntervalSec }
  }
  sessions.delete(sessionId)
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
    await onCompleted()
    return { status: 'completed', appId: polled.clientId, botName: botInfo?.appName || 'Miku' }
  }
  return { status: polled.status, message: 'message' in polled ? polled.message : undefined }
}
