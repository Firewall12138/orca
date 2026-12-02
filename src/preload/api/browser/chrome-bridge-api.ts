import type {
  ChromeBridgeAgentTargetId,
  ChromeBridgeApprovalDecision,
  ChromeBridgeEvent,
  ChromeBridgePolicyConfig,
  ChromeBridgeStatus
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'

export type ChromeBridgeApi = {
  getStatus: () => Promise<ChromeBridgeStatus>
  installHost: () => Promise<ChromeBridgeStatus>
  uninstallHost: () => Promise<ChromeBridgeStatus>
  updatePolicy: (policy: ChromeBridgePolicyConfig) => Promise<ChromeBridgeStatus>
  setAgentIntegration: (args: {
    agentId: ChromeBridgeAgentTargetId
    enabled: boolean
  }) => Promise<ChromeBridgeStatus>
  controlTab: (args: {
    action: 'focus' | 'claim' | 'detach' | 'stop_all'
    tabId?: number
  }) => Promise<ChromeBridgeStatus>
  resolveApproval: (args: {
    approvalId: string
    decision: ChromeBridgeApprovalDecision
  }) => Promise<ChromeBridgeStatus>
  resolveHandoff: (args: { handoffId: string; resumed: boolean }) => Promise<ChromeBridgeStatus>
  openExtensionFolder: () => Promise<string>
  onEvent: (callback: (event: ChromeBridgeEvent) => void) => () => void
}
