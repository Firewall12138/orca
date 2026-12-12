import { ipcRenderer } from 'electron'
import type {
  MemoryBackendJobStatus,
  MemoryBackendRuntimeStatus,
  OrchestrationBoardState
} from '../../../shared/orchestration-board/orchestration-board-types'
import type { PreloadApi } from '../../api-types'

export const orchestrationBoardApi = {
  getState: () => ipcRenderer.invoke('orchestrationBoard:getState'),
  replaceState: (next) => ipcRenderer.invoke('orchestrationBoard:replaceState', next),
  refreshCatalog: () => ipcRenderer.invoke('orchestrationBoard:refreshCatalog'),
  saveAttachment: (input) => ipcRenderer.invoke('orchestrationBoard:saveAttachment', input),
  pickAttachments: () => ipcRenderer.invoke('orchestrationBoard:pickAttachments'),
  readClipboard: (options) => ipcRenderer.invoke('orchestrationBoard:readClipboard', options),
  inspectWorktree: (worktreePath) =>
    ipcRenderer.invoke('orchestrationBoard:inspectWorktree', worktreePath),
  deriveRequirementSeed: (rawContext) =>
    ipcRenderer.invoke('orchestrationBoard:deriveRequirementSeed', rawContext),
  suggestStaging: (input) => ipcRenderer.invoke('orchestrationBoard:suggestStaging', input),
  writeHandoff: (input) => ipcRenderer.invoke('orchestrationBoard:writeHandoff', input),
  runProbe: (waitId) => ipcRenderer.invoke('orchestrationBoard:runProbe', waitId),
  wakeWait: (waitId) => ipcRenderer.invoke('orchestrationBoard:wakeWait', waitId),
  feishuStartQr: (input) => ipcRenderer.invoke('orchestrationBoard:feishuStartQr', input),
  feishuPollQr: (sessionId) => ipcRenderer.invoke('orchestrationBoard:feishuPollQr', sessionId),
  feishuSaveConfig: (input) => ipcRenderer.invoke('orchestrationBoard:feishuSaveConfig', input),
  feishuReply: (input) => ipcRenderer.invoke('orchestrationBoard:feishuReply', input),
  setOutsideCapture: (enabled) =>
    ipcRenderer.invoke('orchestrationBoard:setOutsideCapture', enabled),
  setCaptureExpanded: (expanded) =>
    ipcRenderer.invoke('orchestrationBoard:setCaptureExpanded', expanded),
  moveCaptureY: (deltaY) => ipcRenderer.invoke('orchestrationBoard:moveCaptureY', deltaY),
  revealOutsideCapture: (expanded) =>
    ipcRenderer.invoke('orchestrationBoard:revealOutsideCapture', expanded),
  openMainBoard: () => ipcRenderer.invoke('orchestrationBoard:openMainBoard'),
  provisionVocaloidBots: (overwriteSouls) =>
    ipcRenderer.invoke('orchestrationBoard:provisionVocaloidBots', overwriteSouls),
  getMemoryStatus: () => ipcRenderer.invoke('orchestrationBoard:getMemoryStatus'),
  getMemoryJobStatus: () => ipcRenderer.invoke('orchestrationBoard:getMemoryJobStatus'),
  applyMemoryProfile: (input) => ipcRenderer.invoke('orchestrationBoard:applyMemoryProfile', input),
  runAutoDream: (force) => ipcRenderer.invoke('orchestrationBoard:runAutoDream', force),
  onStateChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: OrchestrationBoardState) =>
      callback(state)
    ipcRenderer.on('orchestrationBoard:stateChanged', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:stateChanged', listener)
  },
  onOpenMainBoard: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('orchestrationBoard:openMainBoard', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:openMainBoard', listener)
  },
  onToggleBoard: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('orchestrationBoard:toggleBoard', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:toggleBoard', listener)
  },
  onToggleInbox: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('orchestrationBoard:toggleInbox', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:toggleInbox', listener)
  },
  onCaptureExpandedChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, expanded: boolean) => callback(expanded)
    ipcRenderer.on('orchestrationBoard:captureExpandedChanged', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:captureExpandedChanged', listener)
  },
  onMemoryJobChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { job: MemoryBackendJobStatus; status: MemoryBackendRuntimeStatus }
    ) => callback(payload)
    ipcRenderer.on('orchestrationBoard:memoryJobChanged', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:memoryJobChanged', listener)
  }
} satisfies PreloadApi['orchestrationBoard']
