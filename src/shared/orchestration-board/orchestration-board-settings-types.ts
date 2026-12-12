import type { EngineSelection } from './orchestration-board-types'

export type ExternalWaitItem = {
  id: string
  requirementId: string
  subtaskId: string
  subtaskSeq: number
  title: string
  scriptId: string | null
  customCommand: string | null
  status: 'watching' | 'ready' | 'failed'
  lastCheckedAt: number | null
  lastOutput: string
  intervalSec: number
  autoWake: boolean
  createdAt: number
}

export type ProbeScriptItem = {
  id: string
  name: string
  description: string
  command: string
  readyPattern: string
  category: 'ppe' | 'acl' | 'data' | 'custom'
  builtIn?: boolean
}

export type VocaloidBotSlot = {
  id: string
  order: number
  name: string
  role: 'dispatcher' | 'memory' | 'intake' | 'manager'
  roleLabel: string
  boundRequirementId: string | null
  status: 'active' | 'idle'
  defaultEngine: EngineSelection
}

export type FeishuInboundSummary = {
  id: string
  messageId: string
  chatId: string
  senderOpenId: string
  preview: string
  routedTo: 'staging' | 'miku'
  receivedAt: number
}

export type FeishuBridgeSettings = {
  enabled: boolean
  region: 'feishu' | 'lark'
  appId: string
  hasSecret: boolean
  botName: string
  botOpenId: string
  defaultRoute: 'staging' | 'miku'
  allowedChatIds: string[]
  allowedSenderOpenIds: string[]
  wsState: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  lastError: string | null
  recentInbound: FeishuInboundSummary[]
}

export type MemoryEmbeddingProfile = 'multilingual-e5-small' | 'bge-zh' | 'bge-m3' | 'internal-http'

export type MemoryBackendSettings = {
  embeddingProfile: MemoryEmbeddingProfile
  httpEndpoint: string
  rerankerEnabled: boolean
  basicMemoryRoot: string
}

export type MemoryBackendRuntimeStatus = {
  provider: string
  model: string
  apiBase: string | null
  rerankerEnabled: boolean
  rerankerModel: string
  activeL2Notes: number
}

export type MemoryBackendJobStatus = {
  id: string | null
  running: boolean
  kind: 'reindex' | 'autodream' | null
  profile?: MemoryEmbeddingProfile
  model?: string
  startedAt?: number
  finishedAt?: number
  ok?: boolean
  message?: string
}

export type MemoryAutoDreamResult = {
  ok: boolean
  ran: boolean
  compactedCount: number
  overWatermarkNotes: string[]
  reindexed: boolean
  message?: string
}

export type SafetyRedlines = {
  global: string[]
  repoByPath: Record<string, string[]>
}

export type FeishuQrStartResult = {
  sessionId: string
  verificationUriComplete: string
  qrSvgDataUrl: string
  expiresAt: number
  intervalSec: number
}

export type FeishuQrPollResult =
  | { status: 'pending'; nextIntervalSec: number }
  | { status: 'completed'; appId: string; botName: string }
  | { status: 'expired' | 'denied' | 'error'; message?: string }

export type BasicMemoryHandoffResult = {
  notePath: string
  anchor: string
  appended: boolean
  summaryLine: string
}

export type GitWorktreeInspectResult = {
  dirtyCount: number
  diffStat: string
  behindMainCount: number
  branch: string
}
