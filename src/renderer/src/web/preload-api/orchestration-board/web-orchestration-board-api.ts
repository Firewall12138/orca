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
        subtaskTitle: raw.trim().slice(0, 22) || '梳理上下文'
      }),
    suggestStaging: () => Promise.resolve(null),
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
    onStateChanged: () => () => {},
    onOpenMainBoard: () => () => {},
    onToggleBoard: () => () => {},
    onToggleInbox: () => () => {},
    onCaptureExpandedChanged: () => () => {},
    onMemoryJobChanged: () => () => {}
  }
}
