import { isBridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import { CdpLane } from './cdp-lane'
import { NativeTransport } from './native-transport'
import { dispatchBridgeRpc, type DispatchContext, type DownloadRecord } from './rpc-dispatch'
import { TabGroupController } from './tab-groups'
import { PerTabQueue } from './tab-queue'

type PolicyAction = 'allow' | 'confirm_write' | 'deny'

function isPolicyAction(value: unknown): value is PolicyAction {
  return value === 'allow' || value === 'confirm_write' || value === 'deny'
}

type CachedPolicy = {
  defaultAction: PolicyAction
  rules: { pattern: string; action: PolicyAction }[]
}

const queue = new PerTabQueue()
const cdp = new CdpLane(queue)
const groups = new TabGroupController()
const recentDownloads: DownloadRecord[] = []

let showVirtualCursor = true
let preferLightLane = true
let cachedPolicy: CachedPolicy = { defaultAction: 'allow', rules: [] }

function resolveHostFromUrl(url?: string): string {
  if (!url || !url.includes('://') || url.startsWith('chrome')) {
    return ''
  }
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function evaluateCachedPolicy(host: string): PolicyAction {
  if (!host || host === 'localhost' || host === '127.0.0.1') {
    return 'allow'
  }
  let matched: PolicyAction | null = null
  for (const rule of cachedPolicy.rules) {
    const pat = rule.pattern.trim().toLowerCase()
    const hit = pat.startsWith('*.')
      ? host === pat.slice(2) || host.endsWith(pat.slice(1))
      : host === pat
    if (hit) {
      if (rule.action === 'deny') {
        return 'deny'
      }
      matched = rule.action
    }
  }
  return matched ?? cachedPolicy.defaultAction
}

const ctx: DispatchContext = {
  cdp,
  groups,
  isConnected: () => transport.isConnected(),
  getRecentDownloads: () => recentDownloads.slice(-20),
  getConfig: () => ({ showVirtualCursor, preferLightLane }),
  updateConfig: (patch) => {
    if (patch.idleDetachMs !== undefined) {
      cdp.setIdleDetachMs(patch.idleDetachMs)
    }
    if (patch.showVirtualCursor !== undefined) {
      showVirtualCursor = patch.showVirtualCursor
    }
    if (patch.preferLightLane !== undefined) {
      preferLightLane = patch.preferLightLane
    }
  }
}

const transport = new NativeTransport((req) => {
  if (req.method === 'config.update' && req.params) {
    const { defaultAction, rules } = req.params
    cachedPolicy = {
      defaultAction: isPolicyAction(defaultAction) ? defaultAction : cachedPolicy.defaultAction,
      rules: Array.isArray(rules)
        ? rules.filter(
            (rule): rule is CachedPolicy['rules'][number] =>
              isBridgeRecord(rule) &&
              typeof rule.pattern === 'string' &&
              isPolicyAction(rule.action)
          )
        : cachedPolicy.rules
    }
  }
  return dispatchBridgeRpc(ctx, req)
})

async function ensureOffscreenKeepalive(): Promise<void> {
  try {
    const offscreenApi = chrome.offscreen
    if (typeof offscreenApi.hasDocument === 'function' && (await offscreenApi.hasDocument())) {
      return
    }
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.DOM_SCRAPING],
      justification: 'Keep Orca native messaging service worker alive during active sessions.'
    })
  } catch {
    // Offscreen may already exist.
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  cdp.cleanupTab(tabId)
  queue.clear(tabId)
  groups.forgetTab(tabId)
  transport.sendNotification('tab.closed', { tabId })
})

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current !== 'complete') {
    return
  }
  void chrome.downloads.search({ id: delta.id }).then(([item]) => {
    if (!item?.filename) {
      return
    }
    recentDownloads.push({
      id: item.id,
      filename: item.filename,
      url: item.url,
      completedAt: Date.now()
    })
    if (recentDownloads.length > 50) {
      recentDownloads.shift()
    }
  })
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'orca_sw_keepalive') {
    transport.ensureConnected()
    sendResponse({ ok: true })
    return false
  }
  if (msg?.type === 'orca_popup_status') {
    const host = resolveHostFromUrl(typeof msg.url === 'string' ? msg.url : '')
    const flow = typeof msg.tabId === 'number' ? cdp.flow.getStatus(msg.tabId) : null
    sendResponse({
      connected: transport.isConnected(),
      attachedCount: cdp.getAttachedTabIds().length,
      sessionCount: groups.listSessions().length,
      host,
      policyAction: host ? evaluateCachedPolicy(host) : undefined,
      flowRecording: flow?.recording ?? false,
      flowCapturedCount: flow?.session?.capturedCount ?? 0
    })
    return false
  }
  if (msg?.type === 'orca_toggle_flow_record' && typeof msg.tabId === 'number') {
    const tabId = msg.tabId
    const active = cdp.flow.getStatus(tabId).recording
    const action = active
      ? Promise.resolve(cdp.stopFlowRecording(tabId, 'popup_stopped'))
      : cdp.startFlowRecording(tabId, { name: 'Popup Recording', clearPrevious: false })
    void action
      .then(() => sendResponse({ ok: true, flowRecording: cdp.flow.getStatus(tabId).recording }))
      .catch((error) =>
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
      )
    return true
  }
  if (
    msg?.type === 'orca_set_domain_policy' &&
    typeof msg.pattern === 'string' &&
    isPolicyAction(msg.action)
  ) {
    const action = msg.action
    cachedPolicy.rules = cachedPolicy.rules.filter(
      (r) => r.pattern.toLowerCase() !== msg.pattern.toLowerCase()
    )
    cachedPolicy.rules.push({ pattern: msg.pattern.toLowerCase(), action })
    transport.sendNotification('policy.upsertFromPopup', { pattern: msg.pattern, action })
    sendResponse({ ok: true })
    return false
  }
  if (msg?.type === 'orca_claim_active_tab' && typeof msg.tabId === 'number') {
    void groups.addTabToSession(msg.tabId, 'manual', 'Orca · Claimed').then(() => {
      sendResponse({ ok: true })
    })
    return true
  }
  if (msg?.type === 'orca_stop_all') {
    void dispatchBridgeRpc(ctx, { jsonrpc: '2.0', id: 'popup-stop', method: 'tabs.stopAll' }).then(
      () => sendResponse({ ok: true })
    )
    return true
  }
  if (msg?.type === 'orca_user_interrupt') {
    const tabId = sender.tab?.id
    if (tabId) {
      void cdp.detachTab(tabId)
      void groups.setTabState(tabId, 'waiting')
      transport.sendNotification('user.interrupt', { tabId })
    }
    sendResponse({ ok: true })
    return false
  }
  return false
})

chrome.alarms.create('orca_bridge_keepalive', { periodInMinutes: 0.4 })
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'orca_bridge_keepalive') {
    transport.ensureConnected()
    void ensureOffscreenKeepalive()
  }
})

transport.connect()
void ensureOffscreenKeepalive()
