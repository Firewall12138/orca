import type { PreloadApi } from '../../../../../preload/api-types'
import {
  CHROME_BRIDGE_EXTENSION_ID,
  DEFAULT_CHROME_BRIDGE_POLICY,
  type ChromeBridgeStatus
} from '../../../../../shared/browser/chrome-bridge/chrome-bridge-types'

function unsupportedStatus(): ChromeBridgeStatus {
  return {
    supported: false,
    extensionBuilt: false,
    extensionDir: '',
    extensionId: CHROME_BRIDGE_EXTENSION_ID,
    replMcpPath: '',
    mcpRuntime: { command: '', env: {} },
    rustBinaryBuilt: false,
    activeEngine: 'none',
    connected: false,
    hostPid: null,
    socketPath: null,
    browsers: [],
    agents: [],
    policy: DEFAULT_CHROME_BRIDGE_POLICY,
    tabs: [],
    sessions: [],
    timeline: [],
    pendingApprovals: [],
    pendingHandoffs: [],
    error: null
  }
}

export function createWebChromeBridgeApi(): PreloadApi['chromeBridge'] {
  return {
    getStatus: () => Promise.resolve(unsupportedStatus()),
    installHost: () => Promise.resolve(unsupportedStatus()),
    uninstallHost: () => Promise.resolve(unsupportedStatus()),
    updatePolicy: () => Promise.resolve(unsupportedStatus()),
    setAgentIntegration: () => Promise.resolve(unsupportedStatus()),
    controlTab: () => Promise.resolve(unsupportedStatus()),
    resolveApproval: () => Promise.resolve(unsupportedStatus()),
    resolveHandoff: () => Promise.resolve(unsupportedStatus()),
    openExtensionFolder: () => Promise.resolve(''),
    onEvent: () => () => {}
  }
}
