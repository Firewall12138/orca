import fs from 'node:fs/promises'
import path from 'node:path'
import { shell } from 'electron'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  CHROME_BRIDGE_EXTENSION_ID,
  CHROME_BRIDGE_NATIVE_HOST_NAME,
  type ChromeBridgeAgentTargetId,
  type ChromeBridgeApprovalDecision,
  type ChromeBridgeBrowserManifestStatus,
  type ChromeBridgeHostEngine,
  type ChromeBridgeManagedSession,
  type ChromeBridgePendingApproval,
  type ChromeBridgePendingHandoff,
  type ChromeBridgePolicyConfig,
  type ChromeBridgeStatus,
  type ChromeBridgeTabInfo,
  type ChromeBridgeTimelineEntry
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { inspectChromeBridgeAgents, syncChromeBridgeAgentMcp } from './chrome-bridge-agent-sync'
import { triggerChromeBridgeReconnect } from './chrome-bridge-event-hub'
import {
  fileExists,
  getBrowserManifestTargets,
  resolveChromeBridgePaths
} from './chrome-bridge-paths'
import { readChromeBridgePolicy, writeChromeBridgePolicy } from './chrome-bridge-policy-store'
import { callChromeBridgeHost } from './chrome-bridge-uds-client'
import { resolveChromeBridgeNodeRuntime } from './chrome-bridge-node-runtime'

type HostPingResult = {
  ok: boolean
  engine: ChromeBridgeHostEngine
  pid: number
  socketPath: string
  pendingApprovals?: ChromeBridgePendingApproval[]
  pendingHandoffs?: ChromeBridgePendingHandoff[]
}

type TabsListResult = {
  tabs: ChromeBridgeTabInfo[]
  sessions: ChromeBridgeManagedSession[]
}

type TimelineResult = {
  timeline: ChromeBridgeTimelineEntry[]
  pendingApprovals: ChromeBridgePendingApproval[]
  pendingHandoffs: ChromeBridgePendingHandoff[]
}

async function inspectBrowserManifests(): Promise<ChromeBridgeBrowserManifestStatus[]> {
  const targets = getBrowserManifestTargets()
  return Promise.all(
    targets.map(async (target) => ({
      ...target,
      installed: await fileExists(target.manifestPath)
    }))
  )
}

export async function getChromeBridgeStatus(): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  const [extensionBuilt, rustBinaryBuilt, browsers, agents, policy] = await Promise.all([
    fileExists(path.join(paths.extensionDir, 'manifest.json')),
    fileExists(paths.rustHostPath),
    inspectBrowserManifests(),
    inspectChromeBridgeAgents(),
    readChromeBridgePolicy(paths.policyPath)
  ])

  if (browsers.some((browser) => browser.installed)) {
    triggerChromeBridgeReconnect()
  }

  let connected = false
  let activeEngine: ChromeBridgeHostEngine = rustBinaryBuilt ? 'rust' : 'node-fallback'
  let hostPid: number | null = null
  let socketPath: string | null = null
  let tabs: ChromeBridgeTabInfo[] = []
  let sessions: ChromeBridgeManagedSession[] = []
  let timeline: ChromeBridgeTimelineEntry[] = []
  let pendingApprovals: ChromeBridgePendingApproval[] = []
  let pendingHandoffs: ChromeBridgePendingHandoff[] = []

  try {
    const ping = await callChromeBridgeHost<HostPingResult>(
      paths.socketDirs,
      'host.ping',
      {},
      1_500
    )
    connected = ping.result.ok === true
    activeEngine = ping.result.engine
    hostPid = ping.result.pid
    socketPath = ping.socketPath
    pendingApprovals = ping.result.pendingApprovals ?? []
    pendingHandoffs = ping.result.pendingHandoffs ?? []

    const [listed, hist] = await Promise.all([
      callChromeBridgeHost<TabsListResult>(paths.socketDirs, 'tabs.list', {}, 2_500),
      callChromeBridgeHost<TimelineResult>(paths.socketDirs, 'host.timeline', {}, 2_000).catch(
        () => null
      )
    ])
    tabs = listed.result.tabs ?? []
    sessions = listed.result.sessions ?? []
    if (hist) {
      timeline = hist.result.timeline ?? []
      pendingApprovals = hist.result.pendingApprovals ?? pendingApprovals
      pendingHandoffs = hist.result.pendingHandoffs ?? pendingHandoffs
    }
    triggerChromeBridgeReconnect()
  } catch {
    connected = false
  }

  return {
    supported: process.platform !== 'win32',
    extensionBuilt,
    extensionDir: paths.extensionDir,
    extensionId: CHROME_BRIDGE_EXTENSION_ID,
    replMcpPath: paths.replMcpPath,
    mcpRuntime: resolveChromeBridgeNodeRuntime(),
    rustBinaryBuilt,
    activeEngine: connected ? activeEngine : rustBinaryBuilt ? 'rust' : 'node-fallback',
    connected,
    hostPid,
    socketPath,
    browsers,
    agents,
    policy,
    tabs,
    sessions,
    timeline,
    pendingApprovals,
    pendingHandoffs,
    error: null
  }
}

export async function installChromeBridgeNativeHost(): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  await fs.mkdir(path.dirname(paths.launcherPath), { recursive: true })

  if (process.platform === 'win32') {
    throw new Error('Chrome Bridge native host is not supported on Windows')
  }
  if (!(await fileExists(paths.fallbackHostPath))) {
    throw new Error('Chrome Bridge is not built; run pnpm build:chrome-bridge')
  }
  const rustHost = quotePosixShell(paths.rustHostPath)
  const runtime = resolveChromeBridgeNodeRuntime()
  const runAsNode = runtime.env.ELECTRON_RUN_AS_NODE === '1' ? 'ELECTRON_RUN_AS_NODE=1 ' : ''
  const script = [
    '#!/bin/sh',
    'export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"',
    `if [ -x ${rustHost} ]; then exec ${rustHost} "$@"; fi`,
    `${runAsNode}exec ${quotePosixShell(runtime.command)} ${quotePosixShell(paths.fallbackHostPath)} "$@"`,
    ''
  ].join('\n')
  await fs.writeFile(paths.launcherPath, script, { encoding: 'utf8', mode: 0o755 })
  await fs.chmod(paths.launcherPath, 0o755)

  const manifestJson = `${JSON.stringify(
    {
      name: CHROME_BRIDGE_NATIVE_HOST_NAME,
      description: 'Orca Chrome Bridge Native Messaging Host (Rust + Node fallback)',
      path: paths.launcherPath,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${CHROME_BRIDGE_EXTENSION_ID}/`]
    },
    null,
    2
  )}\n`

  const targets = getBrowserManifestTargets()
  for (const target of targets) {
    const parent = path.dirname(target.manifestPath)
    const grandParent = path.dirname(parent)
    if (target.browserFamily === 'chrome' || (await fileExists(grandParent))) {
      await fs.mkdir(parent, { recursive: true })
      await fs.writeFile(target.manifestPath, manifestJson, 'utf8')
    }
  }

  if (!(await fileExists(paths.policyPath))) {
    const policy = await readChromeBridgePolicy(paths.policyPath)
    await writeChromeBridgePolicy(paths.policyPath, policy)
  }

  return getChromeBridgeStatus()
}

export async function uninstallChromeBridgeNativeHost(): Promise<ChromeBridgeStatus> {
  const targets = getBrowserManifestTargets()
  await Promise.all(
    targets.map((target) => fs.rm(target.manifestPath, { force: true }).catch(() => {}))
  )
  return getChromeBridgeStatus()
}

export async function updateChromeBridgePolicy(
  policy: ChromeBridgePolicyConfig
): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  await writeChromeBridgePolicy(paths.policyPath, policy)
  await callChromeBridgeHost(paths.socketDirs, 'host.reloadPolicy', {}, 2_000).catch(() => {})
  return getChromeBridgeStatus()
}

export async function setChromeBridgeAgentIntegration(
  agentId: ChromeBridgeAgentTargetId,
  enabled: boolean
): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  await syncChromeBridgeAgentMcp(agentId, enabled, paths.replMcpPath)
  return getChromeBridgeStatus()
}

export async function controlChromeBridgeTab(args: {
  action: 'focus' | 'claim' | 'detach' | 'stop_all'
  tabId?: number
}): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  if (args.action === 'stop_all') {
    await callChromeBridgeHost(paths.socketDirs, 'tabs.stopAll', {}, 3_000)
  } else if (args.action === 'focus' && typeof args.tabId === 'number') {
    await callChromeBridgeHost(paths.socketDirs, 'tabs.focus', { tabId: args.tabId }, 3_000)
  } else if (args.action === 'claim' && typeof args.tabId === 'number') {
    await callChromeBridgeHost(
      paths.socketDirs,
      'tabs.claim',
      { tabId: args.tabId, sessionId: 'orca-ui', sessionTitle: 'Orca · Claimed' },
      3_000
    )
  } else if (args.action === 'detach' && typeof args.tabId === 'number') {
    await callChromeBridgeHost(paths.socketDirs, 'tabs.detach', { tabId: args.tabId }, 3_000)
  }
  return getChromeBridgeStatus()
}

export async function resolveChromeBridgeApproval(
  approvalId: string,
  decision: ChromeBridgeApprovalDecision
): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  await callChromeBridgeHost(
    paths.socketDirs,
    'host.resolveApproval',
    { approvalId, decision },
    3_000
  )
  return getChromeBridgeStatus()
}

export async function resolveChromeBridgeHandoff(
  handoffId: string,
  resumed: boolean
): Promise<ChromeBridgeStatus> {
  const paths = await resolveChromeBridgePaths()
  await callChromeBridgeHost(paths.socketDirs, 'host.resolveHandoff', { handoffId, resumed }, 3_000)
  return getChromeBridgeStatus()
}

export async function openChromeBridgeExtensionFolder(): Promise<string> {
  const paths = await resolveChromeBridgePaths()
  await shell.openPath(paths.extensionDir)
  return paths.extensionDir
}
