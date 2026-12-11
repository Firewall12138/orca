import { ipcRenderer } from 'electron'
import type { OrchestrationBoardState } from '../../../shared/orchestration-board/orchestration-board-types'
import type { PreloadApi } from '../../api-types'

export const orchestrationBoardApi = {
  getState: () => ipcRenderer.invoke('orchestrationBoard:getState'),
  replaceState: (next) => ipcRenderer.invoke('orchestrationBoard:replaceState', next),
  refreshCatalog: () => ipcRenderer.invoke('orchestrationBoard:refreshCatalog'),
  saveAttachment: (input) => ipcRenderer.invoke('orchestrationBoard:saveAttachment', input),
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
  onStateChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: OrchestrationBoardState) =>
      callback(state)
    ipcRenderer.on('orchestrationBoard:stateChanged', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:stateChanged', listener)
  }
} satisfies PreloadApi['orchestrationBoard']
