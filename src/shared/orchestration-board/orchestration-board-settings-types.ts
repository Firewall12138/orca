import type { EngineSelection, OrchestrationAgentId } from './orchestration-board-types'

export type AgentModelChoice = {
  id: string
  label: string
  efforts: string[]
  defaultEffort: string
  contextSizes?: { value: string; label: string }[]
  defaultContextSize?: string
  supportsMaxContext?: boolean
}

export type AgentCatalogItem = {
  id: OrchestrationAgentId
  label: string
  available: boolean
  models: AgentModelChoice[]
}

export type AgentVisibilityPreferences = {
  favorites: OrchestrationAgentId[]
  hidden: OrchestrationAgentId[]
  onlyShowFavorites: boolean
}

export type ExternalWaitTerminalOutcome = 'success' | 'failed' | 'waiting_manual' | 'timeout'

export type ExternalWaitDeliveryStatus =
  | 'pending'
  | 'sent'
  | 'queued'
  | 'skipped_attention'
  | 'session_closed'
  | 'no_session'
  | 'failed'

export type ExternalWaitItem = {
  id: string
  requirementId: string
  subtaskId: string
  subtaskSeq: number
  sessionId?: string | null
  cwd?: string | null
  title: string
  scriptId: string | null
  customCommand: string | null
  wakePrompt?: string | null
  failWakePrompt?: string | null
  terminalPattern?: string | null
  dedupKey?: string | null
  status: 'watching' | 'ready' | 'failed'
  lastCheckedAt: number | null
  lastOutput: string
  intervalSec: number
  maxWaitSec?: number | null
  consecutiveFailures?: number
  autoWake: boolean
  terminalOutcome?: ExternalWaitTerminalOutcome | null
  deliveryStatus?: ExternalWaitDeliveryStatus | null
  deliveryMessage?: string | null
  deliveredAt?: number | null
  createdAt: number
}

export type ProbeScriptItem = {
  id: string
  name: string
  description: string
  command: string
  readyPattern: string
  category: 'pipeline' | 'ppe' | 'acl' | 'data' | 'custom'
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

export type {
  AvailableBotSummary,
  BotCapabilityRole,
  BotCapabilityUpdateResult,
  BotRoleBindings,
  DirectBotDispatchResult,
  DirectDispatchConfig,
  DirectDispatchMode,
  OrchestrationBotConfig
} from './orchestration-bot-config'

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

export type MikuDispatchResult = {
  outcome:
    | 'enqueued_running'
    | 'enqueued_waiting'
    | 'appended_running'
    | 'appended_waiting'
    | 'ephemeral_running'
    | 'miku_triage'
  requirementId: string | null
  requirementName: string | null
  bigTaskId: string | null
  bigTaskTitle: string | null
  createdBigTask?: boolean
  subtaskId: string | null
  subtaskSeq: number | null
  stagingCardId: string | null
  reason: string
  decisionMode?: 'explicit_ref' | 'llm_router' | 'rule_fallback' | 'miku_bot'
  confidence?: number
  appendedRunId?: string | null
  pendingInstructionId?: string
  canSplitAsNew?: boolean
  suggestedMergeSubtaskId?: string | null
  suggestedMergeSubtaskSeq?: number | null
  matchedTags?: string[]
  deliveredInMain?: boolean
  mikuNotified: boolean
  mikuSessionId: string | null
  mikuError?: string
}

export type MergeSuggestionKind = 'subtask_merge' | 'big_task_merge'

export type MergeSuggestionItem = {
  id: string
  pairKey: string
  kind: MergeSuggestionKind
  requirementId: string
  requirementName: string
  sourceId: string
  sourceLabel: string
  targetId: string
  targetLabel: string
  confidence: number
  reason: string
  sharedSignals: string[]
  detectedAt: number
  mode: 'heuristic' | 'llm'
}

export type MergeAdvisorState = {
  lastScannedAt: number | null
  lastBoardFingerprint: string | null
  suggestions: MergeSuggestionItem[]
  dismissedPairKeys: string[]
}

export type RequirementSeedResult = {
  requirementName: string
  bigTaskTitle: string
  subtaskTitle: string
  summary?: string | null
  assembledBy?: 'gumi' | 'rule'
}

export type GumiSubtaskAssembleResult = {
  title: string
  notes: string
  summary: string | null
  assembledBy: 'gumi' | 'rule'
}

export type TetoDistillKind = 'complete_subtask' | 'absorb_subtask' | 'merge_big_tasks'

export type TetoDistillRequest = {
  kind: TetoDistillKind
  requirementId: string
  targetBigTaskId: string
  sourceTitle: string
  sourceNotes?: string
  sourceSeq?: number
  sessionId?: string | null
  userNote?: string
  mergedFacts?: string[]
}

export type TetoDistillResult = {
  ok: boolean
  accepted?: boolean
  updatedPinnedFacts: boolean
  l2NotePath: string | null
  summary: string
}

export type TetoMergeAttachmentRef = {
  name: string
  kind: 'image' | 'file'
  path?: string
}

export type TetoMergeCompressRequest = {
  requirementId: string
  targetBigTaskId: string
  sourceSeq: number
  sourceTitle: string
  sourceNotes: string
  sourceLastReply?: string | null
  sourceAttachments?: TetoMergeAttachmentRef[]
  targetSeq: number
  targetTitle: string
  targetNotes: string
  userReason?: string
  hasNewUserAttachments?: boolean
  sharesSession: boolean
}

export type TetoMergeCompressResult = {
  ok: boolean
  mode: 'same_session_skip' | 'no_pending_skip' | 'llm_compressed' | 'fallback_compact'
  shouldNotifyTargetSession: boolean
  compactPrompt: string
  summary: string
  completedItems: string[]
  pendingItems: string[]
  modelUsed?: string
}
