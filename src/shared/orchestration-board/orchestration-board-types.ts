import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  ExternalWaitItem,
  FeishuBridgeSettings,
  MemoryBackendSettings,
  MergeAdvisorState,
  OrchestrationBotConfig,
  ProbeScriptItem,
  SafetyRedlines,
  VocaloidBotSlot
} from './orchestration-board-settings-types'
import type { TuiAgent } from '../agent-launch/catalog/tui-agent'
import type { ArchiveSnapshotEntry } from './orchestration-lifecycle-types'

export type {
  ArchiveEntryKind,
  ArchiveSnapshotEntry,
  RequirementArchiveSnapshot,
  RequirementLifecycleActionResult,
  RequirementLifecyclePreflight,
  RequirementWorkspaceKind
} from './orchestration-lifecycle-types'

export type {
  AgentCatalogItem,
  AgentModelChoice,
  AgentVisibilityPreferences,
  AvailableBotSummary,
  BasicMemoryHandoffResult,
  BotCapabilityRole,
  BotCapabilityUpdateResult,
  BotRoleBindings,
  DirectBotDispatchResult,
  DirectDispatchConfig,
  DirectDispatchMode,
  ExternalWaitDeliveryStatus,
  ExternalWaitItem,
  ExternalWaitTerminalOutcome,
  FeishuBridgeSettings,
  FeishuInboundSummary,
  FeishuQrPollResult,
  FeishuQrStartResult,
  GitWorktreeInspectResult,
  GumiSubtaskAssembleResult,
  MemoryAutoDreamResult,
  MemoryBackendJobStatus,
  MemoryBackendSettings,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile,
  MergeAdvisorState,
  OrchestrationBotConfig,
  MergeSuggestionItem,
  MergeSuggestionKind,
  MikuDispatchResult,
  ProbeScriptItem,
  RequirementSeedResult,
  SafetyRedlines,
  TetoDistillKind,
  TetoDistillRequest,
  TetoDistillResult,
  TetoMergeAttachmentRef,
  TetoMergeCompressRequest,
  TetoMergeCompressResult,
  VocaloidBotSlot
} from './orchestration-board-settings-types'

export type OrchestrationAgentId = TuiAgent

export type EngineSelection = {
  agent: OrchestrationAgentId
  model: string
  effort: string
  contextSize?: string
}

export type SubtaskStatus =
  | 'waiting'
  | 'running'
  | 'awaiting_reply'
  | 'blocked'
  | 'reviewing'
  | 'done'

export type BigTaskTopology = 'dag' | 'triage_pipeline' | 'iterative_pool'

export type TaskIntentKind = 'deliverable' | 'investigation' | 'ephemeral'

export type TaskRoutingProfile = {
  domainTags: string[]
  entityAliases: string[]
  negativeTags: string[]
  intentKind: TaskIntentKind
  scopeSummary: string
  updatedAt: number
}

export type SessionSlot = {
  id: string
  label: string
  kind: 'persistent' | 'temporary'
  busySubtaskId: string | null
  sessionId: string | null
  tabId: string | null
  engine: EngineSelection
  lastUsedAt: number
}

export type SubtaskInstruction = {
  id: string
  title: string
  text: string
  attachments: RichAttachment[]
  feishuOrigin: FeishuMessageOrigin | null
  createdAt: number
}

export type SubtaskRun = {
  id: string
  engine: EngineSelection
  triggerKind: 'initial' | 'reopen' | 'urgent_fork' | 'handoff' | 'retry' | 'relay'
  instruction?: SubtaskInstruction
  resultPreview?: string
  awaitingDispatch?: boolean
  sessionId: string | null
  tabId: string | null
  startedAt: number
  endedAt: number | null
  summary: string
  handoffAnchor?: string
}

export type RichAttachment = {
  id: string
  kind: 'image' | 'file'
  name: string
  mimeType: string
  path?: string
  previewDataUrl?: string
  sizeBytes?: number
}

export type FeishuMessageOrigin = {
  appId: string
  chatId: string
  chatType?: string
  messageId: string
  threadId?: string
  rootId?: string
  senderOpenId?: string
  senderName?: string
}

export type SubtaskQuestion = {
  kind: 'decision' | 'approval' | 'clarify'
  prompt: string
  options?: string[]
  dryRunPreview?: string
}

export type SubtaskItem = {
  id: string
  seq: number
  requirementId: string
  bigTaskId: string
  title: string
  status: SubtaskStatus
  engine: EngineSelection
  slotId: string | null
  queueOrder: number
  /** Strict 1-parent -> 1-child serial dependency link (A -> B -> C). */
  blockedBySubtaskId?: string | null
  pendingInstructions?: SubtaskInstruction[]
  runs: SubtaskRun[]
  activeRunId: string | null
  externalWaitId: string | null
  diffStat: string | null
  question: SubtaskQuestion | null
  replyDraft: string | null
  feishuOrigin: FeishuMessageOrigin | null
  attachments: RichAttachment[]
  notes: string
  ephemeral?: boolean
  routingProfile?: TaskRoutingProfile
  createdAt: number
  updatedAt: number
}

export type BigTaskItem = {
  id: string
  requirementId: string
  title: string
  topology: BigTaskTopology
  defaultEngine: EngineSelection
  slots: SessionSlot[]
  pinnedFacts: string[]
  routingProfile?: TaskRoutingProfile
  order: number
  createdAt: number
  updatedAt: number
}

export type RequirementItem = {
  id: string
  name: string
  worktreeId: string | null
  worktreePath: string | null
  repoName: string | null
  branch: string | null
  isMainWorktree?: boolean
  assignedBotId: string | null
  constraints: string[]
  autoNamingPending: boolean
  lastActiveAt: number
  createdAt: number
}

export type StagingSuggestion = {
  requirementId: string
  requirementName: string
  confidence: number
  reason: string
}

export type GumiPreTriageHint = {
  requirementId: string
  requirementName: string
  confidence: number
  reason: string
  summary?: string | null
}

export type StagingCard = {
  id: string
  title: string
  body: string
  summary?: string | null
  attachments: RichAttachment[]
  source: 'local' | 'dropzone' | 'feishu'
  requirementId: string | null
  suggestion: StagingSuggestion | null
  classifying: boolean
  pendingMiku?: boolean
  feishuOrigin: FeishuMessageOrigin | null
  createdAt: number
}

export type OrchestrationBoardState = {
  schemaVersion: number
  nextSeq: number
  activeRequirementId: string | null
  revision?: number
  autoAdvanceQueue?: boolean
  viewMode: 'focus' | 'requirement'
  outsideCaptureEnabled: boolean
  /** Whether in-window edge tabs (看板/待办) and the floating board launcher button are shown. */
  floatingTriggersEnabled?: boolean
  requirements: RequirementItem[]
  bigTasks: BigTaskItem[]
  subtasks: SubtaskItem[]
  stagingCards: StagingCard[]
  archive: ArchiveSnapshotEntry[]
  hiddenWorktreeIds?: string[]
  mergeAdvisor?: MergeAdvisorState
  externalWaits: ExternalWaitItem[]
  probeScripts: ProbeScriptItem[]
  vocaloidRoster: VocaloidBotSlot[]
  botConfig?: OrchestrationBotConfig
  feishu: FeishuBridgeSettings
  memory: MemoryBackendSettings
  redlines: SafetyRedlines
  agentCatalog: AgentCatalogItem[]
  agentPreferences: AgentVisibilityPreferences
}
