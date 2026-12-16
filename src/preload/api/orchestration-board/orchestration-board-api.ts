import type { LarkRegion } from '../../../shared/connector-bot-lark-contract'
import type {
  AvailableBotSummary,
  BasicMemoryHandoffResult,
  BotCapabilityRole,
  BotCapabilityUpdateResult,
  DirectBotDispatchResult,
  FeishuMessageOrigin,
  FeishuQrPollResult,
  FeishuQrStartResult,
  GitWorktreeInspectResult,
  GumiSubtaskAssembleResult,
  MemoryAutoDreamResult,
  MemoryBackendJobStatus,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile,
  MikuDispatchResult,
  OrchestrationBoardState,
  RequirementItem,
  RequirementLifecycleActionResult,
  RequirementLifecyclePreflight,
  RequirementSeedResult,
  RichAttachment,
  StagingCard,
  StagingSuggestion,
  SubtaskItem,
  TetoDistillRequest,
  TetoDistillResult,
  TetoMergeCompressRequest,
  TetoMergeCompressResult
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
  deriveRequirementSeed: (rawContext: string) => Promise<RequirementSeedResult>
  assembleSubtask: (input: {
    bigTaskId: string
    rawTitle: string
    rawNotes: string
  }) => Promise<GumiSubtaskAssembleResult>
  tetoDistill: (input: TetoDistillRequest) => Promise<TetoDistillResult>
  tetoCompressMerge: (input: TetoMergeCompressRequest) => Promise<TetoMergeCompressResult>
  suggestStaging: (input: { title: string; body: string }) => Promise<StagingSuggestion | null>
  dispatchToMiku: (input: {
    text: string
    title?: string
    attachments?: RichAttachment[]
    source?: StagingCard['source']
    feishuOrigin?: FeishuMessageOrigin | null
    stagingCardId?: string | null
    preferredRequirementId?: string | null
    emitLaunchEvent?: boolean
  }) => Promise<MikuDispatchResult>
  listBots: () => Promise<AvailableBotSummary[]>
  dispatchToBot: (input: {
    botId?: string | null
    text: string
    title?: string
    attachments?: RichAttachment[]
    openNewChat?: boolean
    focusNewChat?: boolean
  }) => Promise<DirectBotDispatchResult>
  setVocaloidPresetEnabled: (enabled: boolean) => Promise<{
    state: OrchestrationBoardState
    provision?: {
      created: string[]
      updated: string[]
      skipped: string[]
      errors: string[]
    }
    pausedNames: string[]
  }>
  setVocaloidPresetHidden: (hidden: boolean) => Promise<{
    state: OrchestrationBoardState
    affectedNames: string[]
  }>
  setVocaloidExpansionBots: (enabledExpansionBotIds: string[]) => Promise<{
    state: OrchestrationBoardState
    provision?: {
      created: string[]
      updated: string[]
      skipped: string[]
      errors: string[]
    }
    affectedNames: string[]
  }>
  removeVocaloidPresetBots: (deleteFolder?: boolean) => Promise<{
    state: OrchestrationBoardState
    removed: string[]
    errors: string[]
  }>
  setBotCapabilities: (input: {
    botId: string
    capabilities: BotCapabilityRole[]
  }) => Promise<BotCapabilityUpdateResult>
  refineTaskLabels: (input: {
    mode: 'subtask_and_big_task' | 'big_task_only'
    bigTaskId: string
    subtaskId?: string | null
    newInstruction?: string
  }) => Promise<{ accepted: boolean }>
  sendToSession: (input: {
    sessionId: string
    prompt: string
    attachments?: RichAttachment[]
  }) => Promise<{ ok: boolean; sessionId: string; sessionClosed?: boolean; error?: string }>
  readSessionLastReply: (sessionId: string) => Promise<string | null>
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
  inspectRequirementLifecycle: (
    requirementId: string
  ) => Promise<RequirementLifecyclePreflight | null>
  archiveOrDeleteRequirement: (input: {
    requirementId: string
    mode: 'hide_only' | 'archive_teardown' | 'delete_teardown'
    summary?: string
    closeMemory?: boolean
    deleteLocalBranch?: boolean
    force?: boolean
  }) => Promise<RequirementLifecycleActionResult>
  reopenArchivedRequirement: (archiveId: string) => Promise<RequirementLifecycleActionResult>
  mergeRequirementsWorkspace: (input: {
    sourceRequirementId: string
    targetRequirementId: string
    teardownSource?: boolean
  }) => Promise<RequirementLifecycleActionResult>
  runMergeAdvisorScan: (force?: boolean) => Promise<{
    ran: boolean
    skippedReason?: 'unchanged' | 'no_candidates' | 'busy' | 'desktop_only'
    suggestionCount: number
    mode: 'heuristic' | 'llm' | 'none'
    state: OrchestrationBoardState
  }>
  onStateChanged: (listener: (state: OrchestrationBoardState) => void) => () => void
  onOpenMainBoard: (listener: () => void) => () => void
  onToggleBoard: (listener: () => void) => () => void
  onToggleInbox: (listener: () => void) => () => void
  onCaptureExpandedChanged: (listener: (expanded: boolean) => void) => () => void
  onMemoryJobChanged: (
    listener: (payload: { job: MemoryBackendJobStatus; status: MemoryBackendRuntimeStatus }) => void
  ) => () => void
  onLaunchSubtaskRequested: (listener: (payload: { subtaskId: string }) => void) => () => void
}
