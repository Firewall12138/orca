import {
  bridgeRecord,
  bridgeString
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import type { CdpLane } from './cdp-lane'
import type { RpcRequestMessage } from './native-transport'
import {
  assertToctouOrigin,
  ensurePageKernel,
  handleAxAct,
  handleCuaInput,
  runOverlay
} from './rpc-input-handlers'
import { handleFlowRpc } from './rpc-flow-handlers'
import type { TabGroupController } from './tab-groups'

export type DownloadRecord = {
  id: number
  filename: string
  url: string
  completedAt: number
}

export type DispatchContext = {
  cdp: CdpLane
  groups: TabGroupController
  isConnected: () => boolean
  getRecentDownloads: () => DownloadRecord[]
  getConfig: () => { showVirtualCursor: boolean; preferLightLane: boolean }
  updateConfig: (patch: {
    idleDetachMs?: number
    showVirtualCursor?: boolean
    preferLightLane?: boolean
  }) => void
}

export async function dispatchBridgeRpc(
  ctx: DispatchContext,
  req: RpcRequestMessage
): Promise<unknown> {
  const p = req.params ?? {}
  const tabId = typeof p.tabId === 'number' ? p.tabId : 0
  const sessionId = typeof p.sessionId === 'string' ? p.sessionId : 'default'
  const cfg = ctx.getConfig()
  if (typeof p.checkedUrl === 'string') {
    await assertToctouOrigin(tabId, p.checkedUrl)
  }

  switch (req.method) {
    case 'bridge.status': {
      const tabs = await chrome.tabs.query({})
      return {
        connected: ctx.isConnected(),
        attachedTabIds: ctx.cdp.getAttachedTabIds(),
        sessions: ctx.groups.listSessions(),
        tabCount: tabs.length,
        ...cfg
      }
    }
    case 'config.update': {
      ctx.updateConfig({
        idleDetachMs: typeof p.idleDetachMs === 'number' ? p.idleDetachMs : undefined,
        showVirtualCursor:
          typeof p.showVirtualCursor === 'boolean' ? p.showVirtualCursor : undefined,
        preferLightLane: typeof p.preferLightLane === 'boolean' ? p.preferLightLane : undefined
      })
      return { ok: true }
    }
    case 'tabs.list': {
      const tabs = await chrome.tabs.query({})
      const attached = new Set(ctx.cdp.getAttachedTabIds())
      return {
        tabs: tabs.map((t) => ({
          id: t.id ?? 0,
          windowId: t.windowId,
          title: t.title ?? '',
          url: t.url ?? '',
          active: t.active,
          groupId: t.groupId ?? -1,
          attached: t.id !== undefined && attached.has(t.id)
        })),
        sessions: ctx.groups.listSessions()
      }
    }
    case 'tabs.open': {
      const url = typeof p.url === 'string' && p.url ? p.url : 'about:blank'
      const tab = await chrome.tabs.create({ url, active: p.active === true })
      if (!tab.id) {
        throw new Error('Failed to create Chrome tab')
      }
      const groupId = await ctx.groups.addTabToSession(
        tab.id,
        sessionId,
        bridgeString(p.sessionTitle)
      )
      await ctx.groups.setSessionState(sessionId, 'running')
      return { tabId: tab.id, groupId, url: tab.url ?? url, title: tab.title ?? '' }
    }
    case 'tabs.claim': {
      const tab = await chrome.tabs.get(tabId)
      const groupId = await ctx.groups.addTabToSession(
        tabId,
        sessionId,
        bridgeString(p.sessionTitle)
      )
      await ctx.groups.setSessionState(sessionId, 'running')
      return { tabId, groupId, url: tab.url ?? '', title: tab.title ?? '' }
    }
    case 'tabs.focus': {
      const tab = await chrome.tabs.get(tabId)
      await chrome.tabs.update(tabId, { active: true })
      await chrome.windows.update(tab.windowId, { focused: true })
      return { focused: true }
    }
    case 'tabs.close': {
      await ctx.cdp.detachTab(tabId)
      await chrome.tabs.remove(tabId)
      ctx.groups.forgetTab(tabId)
      return { closed: true }
    }
    case 'tabs.detach': {
      await ctx.cdp.detachTab(tabId)
      await runOverlay(ctx, tabId, 'destroy')
      await ctx.groups.setTabState(tabId, 'idle')
      return { detached: true }
    }
    case 'tabs.stopAll': {
      const attachedIds = ctx.cdp.getAttachedTabIds()
      await Promise.all(attachedIds.map((id) => runOverlay(ctx, id, 'destroy')))
      await ctx.cdp.detachAll()
      for (const s of ctx.groups.listSessions()) {
        await ctx.groups.setSessionState(s.sessionId, 'idle')
      }
      return { stopped: true, detachedCount: attachedIds.length }
    }
    case 'session.state': {
      await ctx.groups.setSessionState(
        sessionId,
        p.state === 'running' || p.state === 'waiting' || p.state === 'done' ? p.state : 'idle'
      )
      return { ok: true }
    }
    case 'tab.navigate': {
      await assertToctouOrigin(tabId, bridgeString(p.expectedUrl))
      const url = String(p.url ?? '')
      if (url === 'back') {
        await chrome.tabs.goBack(tabId)
      } else if (url === 'forward') {
        await chrome.tabs.goForward(tabId)
      } else if (url === 'reload') {
        await chrome.tabs.reload(tabId)
      } else {
        await chrome.tabs.update(tabId, { url })
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, typeof p.timeoutMs === 'number' ? p.timeoutMs : 8_000)
        const listener = (id: number, info: { status?: string }) => {
          if (id === tabId && info.status === 'complete') {
            clearTimeout(timer)
            chrome.tabs.onUpdated.removeListener(listener)
            resolve()
          }
        }
        chrome.tabs.onUpdated.addListener(listener)
      })
      const updated = await chrome.tabs.get(tabId)
      return { tabId, url: updated.url ?? '', title: updated.title ?? '' }
    }
    case 'ax.snapshot': {
      await ctx.groups.setTabState(tabId, 'running')
      if (cfg.preferLightLane && p.forceCdp !== true) {
        try {
          await ensurePageKernel(tabId)
          const [res] = await chrome.scripting.executeScript({
            target: { tabId },
            func: (interactiveOnly: boolean, maxNodes: number) =>
              globalThis.__orcaPageKernel?.snapshot({ interactiveOnly, maxNodes }),
            args: [p.interactiveOnly !== false, typeof p.maxNodes === 'number' ? p.maxNodes : 450]
          })
          return { tabId, lane: 'light', ...bridgeRecord(res?.result) }
        } catch {
          // Fall back to CDP AX tree if CSP prevents scripting.
        }
      }
      const nodes = await ctx.cdp.captureFullAxNodes(
        tabId,
        typeof p.maxNodes === 'number' ? p.maxNodes : 450
      )
      const tab = await chrome.tabs.get(tabId)
      return { tabId, lane: 'cdp', title: tab.title ?? '', url: tab.url ?? '', nodes }
    }
    case 'page.readArticle': {
      await ensurePageKernel(tabId)
      const [res] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => globalThis.__orcaPageKernel?.readArticle()
      })
      return { lane: 'light', ...bridgeRecord(res?.result) }
    }
    case 'ax.locate': {
      await ensurePageKernel(tabId)
      const [res] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (query: Record<string, unknown>) => globalThis.__orcaPageKernel?.locate(query),
        args: [bridgeRecord(p.query)]
      })
      return res.result
    }
    case 'ax.act':
      return handleAxAct(ctx, tabId, p)
    case 'cua.input':
      return handleCuaInput(ctx, tabId, p)
    case 'page.screenshot': {
      await runOverlay(ctx, tabId, 'hide')
      try {
        const metrics = await ctx.cdp.send<{
          cssVisualViewport?: { clientWidth?: number; clientHeight?: number }
        }>(tabId, 'Page.getLayoutMetrics')
        const shot = await ctx.cdp.send<{ data?: string }>(tabId, 'Page.captureScreenshot', {
          format: 'jpeg',
          quality: 80
        })
        return {
          tabId,
          data: shot.data ?? '',
          viewportWidth: metrics.cssVisualViewport?.clientWidth ?? 0,
          viewportHeight: metrics.cssVisualViewport?.clientHeight ?? 0
        }
      } finally {
        await runOverlay(ctx, tabId, 'restore')
      }
    }
    case 'page.eval': {
      await assertToctouOrigin(tabId, bridgeString(p.expectedUrl))
      const res = await ctx.cdp.send<{
        result?: { value?: unknown; description?: string }
        exceptionDetails?: { text?: string }
      }>(tabId, 'Runtime.evaluate', {
        expression: String(p.expression ?? 'null'),
        returnByValue: true,
        awaitPromise: true
      })
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.text ?? 'Page script threw an exception')
      }
      return { value: res.result?.value ?? res.result?.description ?? null }
    }
    case 'page.upload': {
      await assertToctouOrigin(tabId, bridgeString(p.expectedUrl))
      const files = Array.isArray(p.files)
        ? p.files.filter((file): file is string => typeof file === 'string')
        : []
      const doc = await ctx.cdp.send<{ root?: { nodeId?: number } }>(tabId, 'DOM.getDocument')
      const queried = await ctx.cdp.send<{ nodeId?: number }>(tabId, 'DOM.querySelector', {
        nodeId: doc.root?.nodeId,
        selector: String(p.selector ?? 'input[type="file"]')
      })
      if (!queried.nodeId) {
        throw new Error('File input element not found')
      }
      await ctx.cdp.send(tabId, 'DOM.setFileInputFiles', { nodeId: queried.nodeId, files })
      return { uploaded: files.length }
    }
    case 'page.logs':
      return { logs: ctx.cdp.getConsoleLogs(tabId, Number(p.limit ?? 100)) }
    case 'page.network':
      return { requests: ctx.cdp.getNetworkRequests(tabId, Number(p.limit ?? 100)) }
    case 'page.flowStart':
    case 'page.flowStop':
    case 'page.flowStatus':
    case 'page.flowDump':
    case 'page.flowClear':
      return handleFlowRpc(ctx, req.method, tabId, p)
    case 'page.downloads':
      return { downloads: ctx.getRecentDownloads() }
    default:
      throw new Error(`Unknown bridge method: ${req.method}`)
  }
}
