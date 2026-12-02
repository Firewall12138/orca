export const CHROME_BRIDGE_EXTENSION_ID = 'gbkokhnofkcgpddagllpofbdclgebekh'
export const CHROME_BRIDGE_NATIVE_HOST_NAME = 'com.orca.chrome_bridge'
export const CHROME_BRIDGE_MCP_SERVER_NAME = 'orca-chrome-bridge'

export type ChromeBridgePolicyAction = 'allow' | 'confirm_write' | 'deny'

export type ChromeBridgeDomainRule = {
  pattern: string
  action: ChromeBridgePolicyAction
}

export type ChromeBridgePolicyConfig = {
  idleDetachMs: number
  showVirtualCursor: boolean
  preferLightLane: boolean
  defaultAction: ChromeBridgePolicyAction
  rules: ChromeBridgeDomainRule[]
}

export type ChromeBridgeSessionState = 'idle' | 'running' | 'waiting' | 'done'

export type ChromeBridgeManagedSession = {
  sessionId: string
  title: string
  groupId: number | null
  state: ChromeBridgeSessionState
  tabIds: number[]
}

export type ChromeBridgeTabInfo = {
  id: number
  windowId: number
  title: string
  url: string
  active: boolean
  groupId: number
  attached: boolean
}

export type ChromeBridgeTimelineEntry = {
  id: number
  timestamp: number
  method: string
  tabId: number | null
  lane: string | null
  durationMs: number
  ok: boolean
  summary: string
  url: string | null
}

export type ChromeBridgeApprovalDecision = 'allow_once' | 'trust_domain' | 'deny'

export type ChromeBridgePendingApproval = {
  approvalId: string
  tabId: number | null
  method: string
  domain: string
  url: string
  summary: string
  createdAt: number
}

export type ChromeBridgePendingHandoff = {
  handoffId: string
  tabId: number
  reason: string
  createdAt: number
}

type ChromeBridgeEventPayloads = {
  timeline_entry: ChromeBridgeTimelineEntry
  approval_requested: ChromeBridgePendingApproval
  approval_resolved: { approvalId: string }
  handoff_requested: ChromeBridgePendingHandoff
  handoff_resolved: { handoffId: string }
  user_interrupt: { tabId: number }
  tabs_changed: Record<string, unknown>
  policy_updated: ChromeBridgePolicyConfig
  connection_changed: { connected: boolean; socketPath?: string }
}

export type ChromeBridgeEvent = {
  [Type in keyof ChromeBridgeEventPayloads]: {
    type: Type
    timestamp: number
    payload: ChromeBridgeEventPayloads[Type]
  }
}[keyof ChromeBridgeEventPayloads]

export type ChromeBridgeAgentTargetId = 'cursor' | 'codex' | 'trae-cli'

export type ChromeBridgeAgentIntegration = {
  id: ChromeBridgeAgentTargetId
  label: string
  configPath: string
  detected: boolean
  configured: boolean
}

export type ChromeBridgeHostEngine = 'rust' | 'node-fallback' | 'none'

export type ChromeBridgeBrowserManifestStatus = {
  browserFamily: 'chrome' | 'edge' | 'brave' | 'chromium'
  label: string
  manifestPath: string
  installed: boolean
}

export type ChromeBridgeStatus = {
  supported: boolean
  extensionBuilt: boolean
  extensionDir: string
  extensionId: string
  replMcpPath: string
  mcpRuntime: { command: string; env: Record<string, string> }
  rustBinaryBuilt: boolean
  activeEngine: ChromeBridgeHostEngine
  connected: boolean
  hostPid: number | null
  socketPath: string | null
  browsers: ChromeBridgeBrowserManifestStatus[]
  agents: ChromeBridgeAgentIntegration[]
  policy: ChromeBridgePolicyConfig
  tabs: ChromeBridgeTabInfo[]
  sessions: ChromeBridgeManagedSession[]
  timeline: ChromeBridgeTimelineEntry[]
  pendingApprovals: ChromeBridgePendingApproval[]
  pendingHandoffs: ChromeBridgePendingHandoff[]
  error: string | null
}

export const DEFAULT_CHROME_BRIDGE_POLICY: ChromeBridgePolicyConfig = {
  idleDetachMs: 20_000,
  showVirtualCursor: true,
  preferLightLane: true,
  defaultAction: 'allow',
  rules: [
    { pattern: 'localhost', action: 'allow' },
    { pattern: '127.0.0.1', action: 'allow' }
  ]
}
