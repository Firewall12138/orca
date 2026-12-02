import { ipcRenderer } from 'electron'
import type { ChromeBridgeEvent } from '../../../shared/browser/chrome-bridge/chrome-bridge-types'
import type { PreloadApi } from '../../api-types'

export const chromeBridgeApi = {
  getStatus: () => ipcRenderer.invoke('chromeBridge:getStatus'),
  installHost: () => ipcRenderer.invoke('chromeBridge:installHost'),
  uninstallHost: () => ipcRenderer.invoke('chromeBridge:uninstallHost'),
  updatePolicy: (policy) => ipcRenderer.invoke('chromeBridge:updatePolicy', policy),
  setAgentIntegration: (args) => ipcRenderer.invoke('chromeBridge:setAgentIntegration', args),
  controlTab: (args) => ipcRenderer.invoke('chromeBridge:controlTab', args),
  resolveApproval: (args) => ipcRenderer.invoke('chromeBridge:resolveApproval', args),
  resolveHandoff: (args) => ipcRenderer.invoke('chromeBridge:resolveHandoff', args),
  openExtensionFolder: () => ipcRenderer.invoke('chromeBridge:openExtensionFolder'),
  onEvent: (callback: (event: ChromeBridgeEvent) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ChromeBridgeEvent): void => {
      callback(payload)
    }
    ipcRenderer.on('chromeBridge:event', listener)
    return () => ipcRenderer.removeListener('chromeBridge:event', listener)
  }
} satisfies PreloadApi['chromeBridge']
