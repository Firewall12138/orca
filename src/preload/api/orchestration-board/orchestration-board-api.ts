import type { LarkRegion } from '../../../shared/connector-bot-lark-contract'
import type {
  BasicMemoryHandoffResult,
  FeishuMessageOrigin,
  FeishuQrPollResult,
  FeishuQrStartResult,
  GitWorktreeInspectResult,
  MemoryAutoDreamResult,
  MemoryBackendJobStatus,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  StagingSuggestion,
  SubtaskItem
} from '../../../shared/orchestration-board/orchestration-board-types'

export type OrchestrationBoardApi = {
  getState: () => Promise<OrchestrationBoardState>
  replaceState: (next: OrchestrationBoardState) => Promise<OrchestrationBoardState>
  refreshCatalog: () => Promise<OrchestrationBoardState>
  saveAttachment: (input: {
    name: string
    mimeType: string
    dataUrl: string
    kind: 'image' | 'file'
  }) => Promise<RichAttachment>
  pickAttachments: () => Promise<RichAttachment[] | null>
  readClipboard: (options?: {
    plainTextOnly?: boolean
  }) => Promise<{ text: string; attachments: RichAttachment[] } | null>
  inspectWorktree: (worktreePath: string) => Promise<GitWorktreeInspectResult>
  deriveRequirementSeed: (rawContext: string) => Promise<{
    requirementName: string
    bigTaskTitle: string
    subtaskTitle: string
  }>
  suggestStaging: (input: { title: string; body: string }) => Promise<StagingSuggestion | null>
  writeHandoff: (input: {
    requirement: RequirementItem
    subtask: SubtaskItem
    fromAgent: string
    toAgent: string
    toModel: string
    toEffort: string
    userNote?: string
  }) => Promise<BasicMemoryHandoffResult>
  runProbe: (waitId: string) => Promise<OrchestrationBoardState>
  wakeWait: (waitId: string) => Promise<OrchestrationBoardState>
  feishuStartQr: (input: { region: LarkRegion; botName: string }) => Promise<FeishuQrStartResult>
  feishuPollQr: (sessionId: string) => Promise<FeishuQrPollResult>
  feishuSaveConfig: (input: {
    enabled: boolean
    region: LarkRegion
    appId: string
    appSecret?: string
    defaultRoute: 'staging' | 'miku'
    allowedChatIds: string[]
    allowedSenderOpenIds: string[]
  }) => Promise<OrchestrationBoardState>
  feishuReply: (input: {
    origin: FeishuMessageOrigin
    text: string
  }) => Promise<{ ok: boolean; error?: string }>
  setOutsideCapture: (enabled: boolean) => Promise<OrchestrationBoardState>
  setCaptureExpanded: (expanded: boolean) => Promise<void>
  moveCaptureY: (deltaY: number) => Promise<void>
  revealOutsideCapture: (expanded?: boolean) => Promise<void>
  openMainBoard: () => Promise<void>
  provisionVocaloidBots: (overwriteSouls?: boolean) => Promise<{
    created: string[]
    updated: string[]
    skipped: string[]
    errors: string[]
  }>
  getMemoryStatus: () => Promise<MemoryBackendRuntimeStatus>
  getMemoryJobStatus: () => Promise<MemoryBackendJobStatus>
  applyMemoryProfile: (input: {
    embeddingProfile: MemoryEmbeddingProfile
    httpEndpoint: string
    rerankerEnabled: boolean
    reindex: boolean
  }) => Promise<{
    ok: boolean
    async?: boolean
    status: MemoryBackendRuntimeStatus
    job?: MemoryBackendJobStatus
    message: string
  }>
  runAutoDream: (force: boolean) => Promise<MemoryAutoDreamResult>
  onStateChanged: (listener: (state: OrchestrationBoardState) => void) => () => void
  onOpenMainBoard: (listener: () => void) => () => void
  onToggleBoard: (listener: () => void) => () => void
  onToggleInbox: (listener: () => void) => () => void
  onCaptureExpandedChanged: (listener: (expanded: boolean) => void) => () => void
  onMemoryJobChanged: (
    listener: (payload: { job: MemoryBackendJobStatus; status: MemoryBackendRuntimeStatus }) => void
  ) => () => void
}
