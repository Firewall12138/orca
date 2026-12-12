import type {
  ExternalWaitItem,
  FeishuBridgeSettings,
  MemoryBackendSettings,
  ProbeScriptItem,
  SafetyRedlines,
  VocaloidBotSlot
} from './orchestration-board-settings-types'
import type { TuiAgent } from '../agent-launch/catalog/tui-agent'

export type {
  BasicMemoryHandoffResult,
  ExternalWaitItem,
  FeishuBridgeSettings,
  FeishuInboundSummary,
  FeishuQrPollResult,
  FeishuQrStartResult,
  GitWorktreeInspectResult,
  MemoryAutoDreamResult,
  MemoryBackendJobStatus,
  MemoryBackendSettings,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile,
  ProbeScriptItem,
  SafetyRedlines,
  VocaloidBotSlot
} from './orchestration-board-settings-types'

export type OrchestrationAgentId = TuiAgent

export type EngineSelection = {
  agent: OrchestrationAgentId
  model: string
  effort: string
  contextSize?: string
}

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

export type SubtaskStatus =
  | 'waiting'
  | 'running'
  | 'awaiting_reply'
  | 'blocked'
  | 'reviewing'
  | 'done'

export type BigTaskTopology = 'dag' | 'triage_pipeline' | 'iterative_pool'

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

export type SubtaskRun = {
  id: string
  engine: EngineSelection
  triggerKind: 'initial' | 'reopen' | 'urgent_fork' | 'handoff' | 'retry'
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
  runs: SubtaskRun[]
  activeRunId: string | null
  externalWaitId: string | null
  diffStat: string | null
  question: SubtaskQuestion | null
  replyDraft: string | null
  feishuOrigin: FeishuMessageOrigin | null
  attachments: RichAttachment[]
  notes: string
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

export type StagingCard = {
  id: string
  title: string
  body: string
  attachments: RichAttachment[]
  source: 'local' | 'dropzone' | 'feishu'
  requirementId: string | null
  suggestion: StagingSuggestion | null
  classifying: boolean
  feishuOrigin: FeishuMessageOrigin | null
  createdAt: number
}

export type ArchiveEntryKind =
  | 'merged_big_task'
  | 'merged_subtask'
  | 'absorbed_subtask'
  | 'deleted_subtask'
  | 'deleted_staging'

export type ArchiveSnapshotEntry = {
  id: string
  kind: ArchiveEntryKind
  title: string
  reason: string
  targetId: string | null
  targetLabel: string | null
  archivedAt: number
  snapshot: {
    bigTask?: BigTaskItem
    subtasks?: SubtaskItem[]
    subtask?: SubtaskItem
    stagingCard?: StagingCard
    attachments?: RichAttachment[]
  }
}

export type OrchestrationBoardState = {
  schemaVersion: number
  nextSeq: number
  activeRequirementId: string | null
  viewMode: 'focus' | 'requirement'
  outsideCaptureEnabled: boolean
  requirements: RequirementItem[]
  bigTasks: BigTaskItem[]
  subtasks: SubtaskItem[]
  stagingCards: StagingCard[]
  archive: ArchiveSnapshotEntry[]
  externalWaits: ExternalWaitItem[]
  probeScripts: ProbeScriptItem[]
  vocaloidRoster: VocaloidBotSlot[]
  feishu: FeishuBridgeSettings
  memory: MemoryBackendSettings
  redlines: SafetyRedlines
  agentCatalog: AgentCatalogItem[]
  agentPreferences: AgentVisibilityPreferences
}
