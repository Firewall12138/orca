import {
  bridgeRecord,
  bridgeString
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import type { DispatchContext } from './rpc-dispatch'

type RectBounds = { x: number; y: number; width: number; height: number }

export function getUrlOrigin(url?: string): string {
  if (!url) {
    return ''
  }
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

export async function assertToctouOrigin(tabId: number, expectedUrl?: string): Promise<void> {
  if (!expectedUrl) {
    return
  }
  const tab = await chrome.tabs.get(tabId)
  const expectedOrigin = getUrlOrigin(expectedUrl)
  const matches =
    expectedOrigin && expectedOrigin !== 'null'
      ? getUrlOrigin(tab.url) === expectedOrigin
      : tab.url === expectedUrl
  if (!matches) {
    throw new Error(
      `Security check failed (TOCTOU): origin changed from ${getUrlOrigin(expectedUrl)} to ${getUrlOrigin(tab.url)}.`
    )
  }
}

export async function ensurePageKernel(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['page-agent.js'],
    injectImmediately: true
  })
}

export async function settleTabAfterAction(tabId: number): Promise<void> {
  await chrome.scripting
    .executeScript({
      target: { tabId },
      func: () => globalThis.__orcaPageKernel?.settleDom()
    })
    .catch(() => {})
}

function invokeOverlayCommand(
  action: string,
  x: number,
  y: number,
  label: string,
  bounds: RectBounds | null
): void {
  const overlay = globalThis.__orcaOverlay
  if (!overlay) {
    return
  }
  if (action === 'move') {
    overlay.move(x, y, label, bounds)
  } else if (action === 'pulse') {
    overlay.pulse(x, y)
  } else if (action === 'hide') {
    overlay.hideForToolUse()
  } else if (action === 'restore') {
    overlay.restoreAfterToolUse()
  } else if (action === 'destroy') {
    overlay.destroy()
  }
}

export async function runOverlay(
  ctx: DispatchContext,
  tabId: number,
  action: 'move' | 'pulse' | 'hide' | 'restore' | 'destroy',
  x = 0,
  y = 0,
  label = '',
  bounds: RectBounds | null = null
): Promise<void> {
  if (!ctx.getConfig().showVirtualCursor && action !== 'hide' && action !== 'destroy') {
    return
  }
  await chrome.scripting
    .executeScript({ target: { tabId }, files: ['overlay-cursor.js'], injectImmediately: true })
    .catch(() => {})
  await chrome.scripting
    .executeScript({
      target: { tabId },
      func: invokeOverlayCommand,
      args: [action, x, y, label, bounds]
    })
    .catch(() => {})
}

export async function handleCuaInput(
  ctx: DispatchContext,
  tabId: number,
  p: Record<string, unknown>
): Promise<unknown> {
  await assertToctouOrigin(tabId, bridgeString(p.expectedUrl) ?? bridgeString(p.checkedUrl))
  await ctx.groups.setTabState(tabId, 'running')
  const kind = String(p.kind ?? 'click')
  const x = Number(p.x ?? 0)
  const y = Number(p.y ?? 0)
  const button = String(p.button ?? 'left')
  const { x: bx, y: by, width, height } = bridgeRecord(p.bounds)
  const bounds =
    typeof bx === 'number' &&
    typeof by === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number'
      ? { x: bx, y: by, width, height }
      : null

  if (kind === 'key') {
    await ctx.cdp.dispatchKeyChord(tabId, String(p.key ?? 'Enter'))
    await settleTabAfterAction(tabId)
    return { ok: true, lane: 'cdp' }
  }
  if (kind === 'type') {
    await ctx.cdp.send(tabId, 'Input.insertText', { text: String(p.text ?? '') })
    await settleTabAfterAction(tabId)
    return { ok: true, lane: 'cdp' }
  }

  await runOverlay(ctx, tabId, 'move', x, y, `CUA ${kind}`, bounds)
  await runOverlay(ctx, tabId, 'hide')
  try {
    if (kind === 'move') {
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    } else if (kind === 'wheel') {
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x,
        y,
        deltaX: Number(p.deltaX ?? 0),
        deltaY: Number(p.deltaY ?? 360)
      })
    } else if (kind === 'drag') {
      const toX = Number(p.toX ?? x)
      const toY = Number(p.toY ?? y)
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button,
        clickCount: 1
      })
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: toX,
        y: toY,
        buttons: 1
      })
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: toX,
        y: toY,
        button,
        clickCount: 1
      })
    } else {
      const clickCount = kind === 'dblclick' ? 2 : 1
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button,
        clickCount
      })
      await ctx.cdp.send(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button,
        clickCount
      })
    }
  } finally {
    await runOverlay(ctx, tabId, 'restore')
    await runOverlay(ctx, tabId, 'pulse', x, y)
  }
  if (kind !== 'move') {
    await settleTabAfterAction(tabId)
  }
  return { ok: true, x, y, lane: 'cdp' }
}

export async function handleAxAct(
  ctx: DispatchContext,
  tabId: number,
  p: Record<string, unknown>
): Promise<unknown> {
  await assertToctouOrigin(tabId, bridgeString(p.expectedUrl) ?? bridgeString(p.checkedUrl))
  await ctx.groups.setTabState(tabId, 'running')
  const action = String(p.action ?? 'click')
  const refId = String(p.refId ?? '')
  const cleanRef = refId.replace(/^@/, '')

  // Support clicking CDP full-AX refs (c1, c2...) via DOM.getBoxModel even on CSP-strict pages.
  if (cleanRef.startsWith('c') && action === 'click') {
    const resolved = await ctx.cdp.resolveCdpRefCenter(tabId, cleanRef)
    if (!resolved) {
      throw new Error(`CDP element ref ${refId} not found; capture a fresh snapshot.`)
    }
    return handleCuaInput(ctx, tabId, {
      kind: 'click',
      x: resolved.x,
      y: resolved.y,
      checkedUrl: p.checkedUrl,
      expectedUrl: p.expectedUrl,
      bounds: resolved.bounds
    })
  }

  await ensurePageKernel(tabId)

  if (action === 'click' && p.trusted !== false) {
    const [resolved] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (r: string) => globalThis.__orcaPageKernel?.resolveRef(r),
      args: [refId]
    })
    const info = resolved?.result
    if (!info?.found || info.x === undefined || info.y === undefined) {
      throw new Error(info?.reason ?? `Element ${refId} not found`)
    }
    return handleCuaInput(ctx, tabId, {
      kind: 'click',
      x: info.x,
      y: info.y,
      checkedUrl: p.checkedUrl,
      expectedUrl: p.expectedUrl,
      bounds: info.bounds
    })
  }

  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (r: string, a: string, payload: Record<string, unknown>) =>
      globalThis.__orcaPageKernel?.actRef(r, a, payload),
    args: [refId, action, { value: p.value, direction: p.direction, pages: p.pages }]
  })
  const out = res?.result
  if (!out?.ok) {
    throw new Error(out?.error ?? `Action ${action} failed on ${refId}`)
  }
  if (action === 'fill' || action === 'click') {
    await settleTabAfterAction(tabId)
  }
  return { ...out, lane: 'light' }
}
