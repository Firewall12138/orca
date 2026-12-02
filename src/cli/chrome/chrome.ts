import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { callChromeBridgeCli } from './chrome-uds'

function emitResult<T>(result: T, json: boolean, formatter: (value: T) => string): void {
  if (json) {
    console.log(JSON.stringify({ ok: true, result }, null, 2))
    return
  }
  console.log(formatter(result))
}

function requireTabId(flags: Map<string, string | boolean>): number {
  const tabId = getOptionalPositiveIntegerFlag(flags, 'tab')
  if (!tabId) {
    throw new RuntimeClientError('invalid_argument', 'Missing required --tab <tabId>')
  }
  return tabId
}

export const CHROME_BRIDGE_HANDLERS: Record<string, CommandHandler> = {
  'chrome status': async ({ json }) => {
    const result = await callChromeBridgeCli<{
      ok: boolean
      engine: string
      version: string
      pid: number
      socketPath: string
    }>('host.ping')
    emitResult(
      result,
      json,
      (v) => `Chrome Bridge online (${v.engine} v${v.version}, pid ${v.pid}) -> ${v.socketPath}`
    )
  },

  'chrome tabs': async ({ json }) => {
    const result = await callChromeBridgeCli<{
      tabs: { id: number; title: string; url: string; active: boolean; attached: boolean }[]
    }>('tabs.list')
    emitResult(result, json, (v) =>
      v.tabs
        .map(
          (t) =>
            `#${t.id}${t.active ? ' [active]' : ''}${t.attached ? ' [CDP]' : ''} ${t.title || '(untitled)'} — ${t.url}`
        )
        .join('\n')
    )
  },

  'chrome open': async ({ flags, json }) => {
    const url = getRequiredStringFlag(flags, 'url')
    const active = flags.get('active') === true
    const result = await callChromeBridgeCli<{ tabId: number; url: string }>('tabs.open', {
      url,
      active,
      sessionId: 'orca-cli'
    })
    emitResult(result, json, (v) => `Opened Chrome tab #${v.tabId}: ${v.url}`)
  },

  'chrome claim': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const result = await callChromeBridgeCli<{ tabId: number; title: string; url: string }>(
      'tabs.claim',
      { tabId, sessionId: 'orca-cli', sessionTitle: 'Orca · CLI' }
    )
    emitResult(result, json, (v) => `Claimed Chrome tab #${v.tabId}: ${v.title || v.url}`)
  },

  'chrome snapshot': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const result = await callChromeBridgeCli<{ text: string; isDiff: boolean; lane: string }>(
      'ax.snapshot',
      {
        tabId,
        disableDiffing: flags.get('full') === true,
        forceCdp: flags.get('cdp') === true
      }
    )
    emitResult(result, json, (v) => v.text)
  },

  'chrome click': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const refId = getOptionalStringFlag(flags, 'ref')
    if (refId) {
      const result = await callChromeBridgeCli('ax.act', { tabId, refId, action: 'click' })
      emitResult(result, json, () => `Clicked ${refId} on tab #${tabId}`)
      return
    }
    const xRaw = getOptionalStringFlag(flags, 'x')
    const yRaw = getOptionalStringFlag(flags, 'y')
    if (!xRaw || !yRaw) {
      throw new RuntimeClientError('invalid_argument', 'Provide --ref <ref> or --x <n> --y <n>')
    }
    const x = Number(xRaw)
    const y = Number(yRaw)
    const result = await callChromeBridgeCli('cua.input', { tabId, kind: 'click', x, y })
    emitResult(result, json, () => `Clicked (${x}, ${y}) on tab #${tabId}`)
  },

  'chrome fill': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const refId = getRequiredStringFlag(flags, 'ref')
    const value = getRequiredStringFlag(flags, 'value')
    const result = await callChromeBridgeCli('ax.act', { tabId, refId, action: 'fill', value })
    emitResult(result, json, () => `Filled ${refId} on tab #${tabId}`)
  },

  'chrome key': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const key = getRequiredStringFlag(flags, 'key')
    const refId = getOptionalStringFlag(flags, 'ref')
    if (refId) {
      await callChromeBridgeCli('ax.act', { tabId, refId, action: 'focus' })
    }
    const result = await callChromeBridgeCli('cua.input', { tabId, kind: 'key', key })
    emitResult(result, json, () => `Pressed ${key} on tab #${tabId}`)
  },

  'chrome eval': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const expression = getRequiredStringFlag(flags, 'expression')
    const result = await callChromeBridgeCli<{ value: unknown }>('page.eval', {
      tabId,
      expression
    })
    emitResult(result, json, (v) =>
      typeof v.value === 'string' ? v.value : JSON.stringify(v.value, null, 2)
    )
  },

  'chrome article': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const result = await callChromeBridgeCli<{ title: string; url: string; text: string }>(
      'page.readArticle',
      { tabId }
    )
    emitResult(result, json, (v) => `# ${v.title}\n${v.url}\n\n${v.text}`)
  },

  'chrome detach': async ({ flags, json }) => {
    const tabId = requireTabId(flags)
    const result = await callChromeBridgeCli('tabs.detach', { tabId })
    emitResult(result, json, () => `Detached debugger from tab #${tabId}`)
  },

  'chrome stop': async ({ json }) => {
    const result = await callChromeBridgeCli<{ detachedCount: number }>('tabs.stopAll')
    emitResult(result, json, (v) => `Stopped Chrome Bridge (${v.detachedCount} tab(s) detached)`)
  }
}
