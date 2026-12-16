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
  assembleSubtask: (input) => ipcRenderer.invoke('orchestrationBoard:assembleSubtask', input),
  tetoDistill: (input) => ipcRenderer.invoke('orchestrationBoard:tetoDistill', input),
  tetoCompressMerge: (input) => ipcRenderer.invoke('orchestrationBoard:tetoCompressMerge', input),
  suggestStaging: (input) => ipcRenderer.invoke('orchestrationBoard:suggestStaging', input),
  dispatchToMiku: (input) => ipcRenderer.invoke('orchestrationBoard:dispatchToMiku', input),
  listBots: () => ipcRenderer.invoke('orchestrationBoard:listBots'),
  dispatchToBot: (input) => ipcRenderer.invoke('orchestrationBoard:dispatchToBot', input),
  setVocaloidPresetEnabled: (enabled) =>
    ipcRenderer.invoke('orchestrationBoard:setVocaloidPresetEnabled', enabled),
  setVocaloidPresetHidden: (hidden) =>
    ipcRenderer.invoke('orchestrationBoard:setVocaloidPresetHidden', hidden),
  setVocaloidExpansionBots: (enabledExpansionBotIds) =>
    ipcRenderer.invoke('orchestrationBoard:setVocaloidExpansionBots', enabledExpansionBotIds),
  removeVocaloidPresetBots: (deleteFolder) =>
    ipcRenderer.invoke('orchestrationBoard:removeVocaloidPresetBots', deleteFolder),
  setBotCapabilities: (input) => ipcRenderer.invoke('orchestrationBoard:setBotCapabilities', input),
  refineTaskLabels: (input) => ipcRenderer.invoke('orchestrationBoard:refineTaskLabels', input),
  sendToSession: (input) => ipcRenderer.invoke('orchestrationBoard:sendToSession', input),
  readSessionLastReply: (sessionId) =>
    ipcRenderer.invoke('orchestrationBoard:readSessionLastReply', sessionId),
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
  inspectRequirementLifecycle: (requirementId) =>
    ipcRenderer.invoke('orchestrationBoard:inspectRequirementLifecycle', requirementId),
  archiveOrDeleteRequirement: (input) =>
    ipcRenderer.invoke('orchestrationBoard:archiveOrDeleteRequirement', input),
  reopenArchivedRequirement: (archiveId) =>
    ipcRenderer.invoke('orchestrationBoard:reopenArchivedRequirement', archiveId),
  mergeRequirementsWorkspace: (input) =>
    ipcRenderer.invoke('orchestrationBoard:mergeRequirementsWorkspace', input),
  runMergeAdvisorScan: (force) =>
    ipcRenderer.invoke('orchestrationBoard:runMergeAdvisorScan', force),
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
  },
  onLaunchSubtaskRequested: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { subtaskId: string }) =>
      callback(payload)
    ipcRenderer.on('orchestrationBoard:launchSubtask', listener)
    return () => ipcRenderer.removeListener('orchestrationBoard:launchSubtask', listener)
  }
} satisfies PreloadApi['orchestrationBoard']
