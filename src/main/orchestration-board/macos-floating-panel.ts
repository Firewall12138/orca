import { app, screen, type BrowserWindow } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'

export const CAPTURE_PILL_WIDTH = 62
export const CAPTURE_PILL_HEIGHT = 164
export const CAPTURE_EXPANDED_WIDTH = 392
export const CAPTURE_EXPANDED_HEIGHT = 252

export function loadCaptureSurface(win: BrowserWindow): void {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(
      `${process.env.ELECTRON_RENDERER_URL}/index.html?surface=orchestration-capture`
    )
  } else {
    void win.loadFile(desktopRendererHtmlPath('index.html'), {
      query: { surface: 'orchestration-capture' }
    })
  }
}

export function attachCaptureCloseGuards(
  win: BrowserWindow,
  callbacks: {
    isQuitting: () => boolean
    onCollapse: () => void
    onHide: () => void
  }
): void {
  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      (input.meta || input.control) &&
      !input.shift &&
      !input.alt &&
      input.key.toLowerCase() === 'w'
    ) {
      event.preventDefault()
      callbacks.onCollapse()
    }
  })
  win.on('close', (event) => {
    if (!callbacks.isQuitting()) {
      event.preventDefault()
      callbacks.onHide()
    }
  })
}

export function computeOutsideCaptureBounds(input: {
  expanded: boolean
  followCursor: boolean
  customY: number | null
  currentWindow: BrowserWindow | null
}): Electron.Rectangle {
  let area = screen.getPrimaryDisplay().workArea
  if (input.followCursor) {
    try {
      area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    } catch {
      // Keep primary display fallback.
    }
  } else if (input.currentWindow && !input.currentWindow.isDestroyed()) {
    try {
      area = screen.getDisplayMatching(input.currentWindow.getBounds()).workArea
    } catch {
      // Keep primary display fallback.
    }
  }
  const width = input.expanded ? CAPTURE_EXPANDED_WIDTH : CAPTURE_PILL_WIDTH
  const height = input.expanded ? CAPTURE_EXPANDED_HEIGHT : CAPTURE_PILL_HEIGHT
  const marginRight = input.expanded ? 12 : 0
  const x = Math.max(area.x + 8, area.x + area.width - width - marginRight)
  const defaultY = area.y + Math.round((area.height - height) / 2)
  const rawY = input.customY ?? defaultY
  const y = Math.min(Math.max(area.y + 36, rawY), area.y + area.height - height - 24)
  return { x, y, width, height }
}

export type MacWorkspaceEvent = 'orca-active' | 'other-active' | 'space-changed'

type NativeFloatingPanelAddon = {
  configure: (handle: Buffer) => boolean
  orderFront: (handle: Buffer, makeKey?: boolean) => boolean
  isAppFrontmost: () => boolean
  startWorkspaceMonitor: (listener: (event: string) => void) => boolean
}

const requireNative = createRequire(import.meta.url)
let cachedAddon: NativeFloatingPanelAddon | null | undefined

function loadFloatingPanelAddon(): NativeFloatingPanelAddon | null {
  if (process.platform !== 'darwin') {
    return null
  }
  if (cachedAddon !== undefined) {
    return cachedAddon
  }
  try {
    const addonPath = join(
      app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'out/native'),
      'orca_floating_panel.node'
    )
    const loaded: unknown = requireNative(addonPath)
    if (
      typeof loaded === 'object' &&
      loaded !== null &&
      'configure' in loaded &&
      'orderFront' in loaded &&
      'isAppFrontmost' in loaded &&
      'startWorkspaceMonitor' in loaded
    ) {
      cachedAddon = loaded as NativeFloatingPanelAddon
      return cachedAddon
    }
  } catch (error) {
    console.warn('[orchestration-capture] Native macOS floating panel addon unavailable:', error)
  }
  cachedAddon = null
  return null
}

export function configureMacFloatingPanel(win: BrowserWindow): boolean {
  const addon = loadFloatingPanelAddon()
  if (!addon || win.isDestroyed()) {
    return false
  }
  try {
    return addon.configure(win.getNativeWindowHandle())
  } catch {
    return false
  }
}

export function orderMacFloatingPanelFront(win: BrowserWindow, makeKey = false): boolean {
  const addon = loadFloatingPanelAddon()
  if (!addon || win.isDestroyed()) {
    return false
  }
  try {
    return addon.orderFront(win.getNativeWindowHandle(), makeKey)
  } catch {
    return false
  }
}

export function isMacOrcaAppFrontmost(): boolean | null {
  const addon = loadFloatingPanelAddon()
  if (!addon) {
    return null
  }
  try {
    return addon.isAppFrontmost()
  } catch {
    return null
  }
}

export function startMacWorkspaceMonitor(listener: (event: MacWorkspaceEvent) => void): boolean {
  const addon = loadFloatingPanelAddon()
  if (!addon) {
    return false
  }
  try {
    return addon.startWorkspaceMonitor((raw) => {
      if (raw === 'orca-active' || raw === 'other-active' || raw === 'space-changed') {
        listener(raw)
      }
    })
  } catch {
    return false
  }
}
