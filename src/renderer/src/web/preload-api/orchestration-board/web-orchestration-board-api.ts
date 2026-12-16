import type { PreloadApi } from '../../../../../preload/api-types'
import { createInitialOrchestrationBoardState } from '../../../../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../../../../shared/orchestration-board/orchestration-board-types'

export function createWebOrchestrationBoardApi(): PreloadApi['orchestrationBoard'] {
  let memoryState: OrchestrationBoardState = createInitialOrchestrationBoardState()
  return {
    getState: () => Promise.resolve(memoryState),
    replaceState: (next) => {
      memoryState = next
      return Promise.resolve(memoryState)
    },
    refreshCatalog: () => Promise.resolve(memoryState),
    saveAttachment: (input) =>
      Promise.resolve({
        id: `att-${Date.now().toString(36)}`,
        kind: input.kind,
        name: input.name,
        mimeType: input.mimeType,
        previewDataUrl: input.kind === 'image' ? input.dataUrl : undefined
      }),
    pickAttachments: () => Promise.resolve(null),
    readClipboard: () => Promise.resolve(null),
    inspectWorktree: () =>
      Promise.resolve({ dirtyCount: 0, diffStat: '', behindMainCount: 0, branch: '' }),
    deriveRequirementSeed: (raw) =>
      Promise.resolve({
        requirementName: raw.trim().slice(0, 10) || '新需求',
        bigTaskTitle: '方案与开发',
        subtaskTitle: raw.trim().slice(0, 22) || '梳理上下文',
        summary: null,
        assembledBy: 'rule'
      }),
    assembleSubtask: (input) =>
      Promise.resolve({
        title: input.rawTitle.trim().slice(0, 28) || '新小任务',
        notes: input.rawNotes.trim(),
        summary: null,
        assembledBy: 'rule'
      }),
    tetoDistill: () =>
      Promise.resolve({
        ok: false,
        updatedPinnedFacts: false,
        l2NotePath: null,
        summary: 'Web 客户端模式未运行 Teto'
      }),
    tetoCompressMerge: (input) =>
      Promise.resolve({
        ok: true,
        mode: input.sharesSession ? 'same_session_skip' : 'fallback_compact',
        shouldNotifyTargetSession: !input.sharesSession,
        compactPrompt: `[Teto 合并压缩摘要] 任务 #${input.sourceSeq}「${input.sourceTitle}」已合并至当前任务 #${input.targetSeq}。`,
        summary: input.sourceTitle,
        completedItems: [],
        pendingItems: []
      }),
    suggestStaging: () => Promise.resolve(null),
    dispatchToMiku: () =>
      Promise.resolve({
        outcome: 'miku_triage',
        requirementId: null,
        requirementName: null,
        bigTaskId: null,
        bigTaskTitle: null,
        subtaskId: null,
        subtaskSeq: null,
        stagingCardId: null,
        reason: 'Web 客户端模式暂不支持直连 Miku',
        mikuNotified: false,
        mikuSessionId: null
      }),
    listBots: () => Promise.resolve([]),
    dispatchToBot: () =>
      Promise.resolve({
        ok: false,
        botId: null,
        botName: null,
        sessionId: null,
        openedNewChat: false,
        error: '桌面端可用'
      }),
    setVocaloidPresetEnabled: () => Promise.resolve({ state: memoryState, pausedNames: [] }),
    setVocaloidPresetHidden: () => Promise.resolve({ state: memoryState, affectedNames: [] }),
    setVocaloidExpansionBots: () => Promise.resolve({ state: memoryState, affectedNames: [] }),
    removeVocaloidPresetBots: () =>
      Promise.resolve({ state: memoryState, removed: [], errors: ['桌面端可用'] }),
    setBotCapabilities: (input) =>
      Promise.resolve({
        ok: false,
        botId: input.botId,
        botName: null,
        injectedCapabilities: [],
        error: '桌面端可用'
      }),
    refineTaskLabels: () => Promise.resolve({ accepted: false }),
    sendToSession: (input) =>
      Promise.resolve({ ok: false, sessionId: input.sessionId, error: '桌面端可用' }),
    readSessionLastReply: () => Promise.resolve(null),
    writeHandoff: () =>
      Promise.resolve({
        notePath: '',
        anchor: `handoff-${Date.now().toString(36)}`,
        appended: false,
        summaryLine: 'Web 客户端模式未写入本地文件'
      }),
    runProbe: () => Promise.resolve(memoryState),
    wakeWait: () => Promise.resolve(memoryState),
    feishuStartQr: () => Promise.reject(new Error('桌面端可用')),
    feishuPollQr: () => Promise.resolve({ status: 'error', message: '桌面端可用' }),
    feishuSaveConfig: () => Promise.resolve(memoryState),
    feishuReply: () => Promise.resolve({ ok: false, error: '桌面端可用' }),
    setOutsideCapture: () => Promise.resolve(memoryState),
    setCaptureExpanded: () => Promise.resolve(),
    moveCaptureY: () => Promise.resolve(),
    revealOutsideCapture: () => Promise.resolve(),
    openMainBoard: () => Promise.resolve(),
    provisionVocaloidBots: () =>
      Promise.resolve({ created: [], updated: [], skipped: [], errors: ['桌面端可用'] }),
    getMemoryStatus: () =>
      Promise.resolve({
        provider: 'fastembed',
        model: 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
        apiBase: null,
        rerankerEnabled: true,
        rerankerModel: 'jinaai/jina-reranker-v2-base-multilingual',
        activeL2Notes: 0
      }),
    getMemoryJobStatus: () =>
      Promise.resolve({
        id: null,
        running: false,
        kind: null
      }),
    applyMemoryProfile: () =>
      Promise.resolve({
        ok: false,
        status: {
          provider: 'fastembed',
          model: 'unconfigured',
          apiBase: null,
          rerankerEnabled: false,
          rerankerModel: '',
          activeL2Notes: 0
        },
        message: '桌面端可用'
      }),
    runAutoDream: () =>
      Promise.resolve({
        ok: false,
        ran: false,
        compactedCount: 0,
        overWatermarkNotes: [],
        reindexed: false,
        message: '桌面端可用'
      }),
    inspectRequirementLifecycle: () => Promise.resolve(null),
    archiveOrDeleteRequirement: () =>
      Promise.resolve({ ok: false, message: '桌面端可用', error: 'desktop_only' }),
    reopenArchivedRequirement: () =>
      Promise.resolve({ ok: false, message: '桌面端可用', error: 'desktop_only' }),
    mergeRequirementsWorkspace: () =>
      Promise.resolve({ ok: false, message: '桌面端可用', error: 'desktop_only' }),
    runMergeAdvisorScan: () =>
      Promise.resolve({
        ran: false,
        skippedReason: 'desktop_only',
        suggestionCount: 0,
        mode: 'none',
        state: memoryState
      }),
    onStateChanged: () => () => {},
    onOpenMainBoard: () => () => {},
    onToggleBoard: () => () => {},
    onToggleInbox: () => () => {},
    onCaptureExpandedChanged: () => () => {},
    onMemoryJobChanged: () => () => {},
    onLaunchSubtaskRequested: () => () => {}
  }
}
