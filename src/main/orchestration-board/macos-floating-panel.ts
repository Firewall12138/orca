import { app, screen, type BrowserWindow } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import {
  logicalKeyTokenFromInput,
  physicalCodeKeyTokenFromInput
} from '../../shared/keybindings/input'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { sendAppMenuPasteRequest } from '../window/editing/app-menu-paste-request'

export const CAPTURE_PILL_WIDTH = 62
export const CAPTURE_PILL_HEIGHT = 164
export const CAPTURE_EXPANDED_WIDTH = 392
export const CAPTURE_EXPANDED_HEIGHT = 304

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
    if (input.type !== 'keyDown') {
      return
    }
    const token =
      logicalKeyTokenFromInput(input) ??
      physicalCodeKeyTokenFromInput(input) ??
      input.key.toUpperCase()
    if ((input.meta || input.control) && !input.shift && !input.alt && token === 'W') {
      event.preventDefault()
      callbacks.onCollapse()
      return
    }
    // Non-activating macOS NSPanels do not receive AppKit NSMenu key equivalents while another app is active.
    if (process.platform === 'darwin' && input.meta && !input.control && !input.alt) {
      if (token === 'V' && !input.shift) {
        event.preventDefault()
        sendAppMenuPasteRequest(win.webContents)
        return
      }
      if (token === 'V' && input.shift) {
        event.preventDefault()
        win.webContents.send('ui:editableContextPaste', { plainTextOnly: true })
        return
      }
      if (token === 'C' && !input.shift) {
        event.preventDefault()
        win.webContents.copy()
        return
      }
      if (token === 'X' && !input.shift) {
        event.preventDefault()
        win.webContents.cut()
        return
      }
      if (token === 'A' && !input.shift) {
        event.preventDefault()
        win.webContents.selectAll()
        return
      }
      if (token === 'Z' && !input.shift) {
        event.preventDefault()
        win.webContents.undo()
        return
      }
      if (token === 'Z' && input.shift) {
        event.preventDefault()
        win.webContents.redo()
      }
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
  customYRatio: number | null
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
  return computeOutsideCaptureBoundsForWorkArea(area, input.expanded, input.customYRatio)
}

export function computeOutsideCaptureBoundsForWorkArea(
  area: Electron.Rectangle,
  expanded: boolean,
  customYRatio: number | null
): Electron.Rectangle {
  const width = expanded ? CAPTURE_EXPANDED_WIDTH : CAPTURE_PILL_WIDTH
  const height = expanded ? CAPTURE_EXPANDED_HEIGHT : CAPTURE_PILL_HEIGHT
  const marginRight = expanded ? 12 : 0
  const x = Math.max(area.x + 8, area.x + area.width - width - marginRight)
  const minY = area.y + 36
  const maxY = Math.max(minY, area.y + area.height - height - 24)
  const ratio = customYRatio === null ? 0.5 : Math.min(1, Math.max(0, customYRatio))
  const y = Math.round(minY + (maxY - minY) * ratio)
  return { x, y, width, height }
}

export function computeCustomYRatioForWorkArea(
  area: Electron.Rectangle,
  expanded: boolean,
  targetY: number
): number {
  const height = expanded ? CAPTURE_EXPANDED_HEIGHT : CAPTURE_PILL_HEIGHT
  const minY = area.y + 36
  const maxY = Math.max(minY, area.y + area.height - height - 24)
  if (maxY <= minY) {
    return 0.5
  }
  return Math.min(1, Math.max(0, (targetY - minY) / (maxY - minY)))
}

export function isCaptureOnDifferentDisplayThanCursor(win: BrowserWindow | null): boolean {
  if (!win || win.isDestroyed()) {
    return false
  }
  try {
    const cursorId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
    const winId = screen.getDisplayMatching(win.getBounds()).id
    return cursorId !== winId
  } catch {
    return false
  }
}

export type MacWorkspaceEvent = 'orca-active' | 'other-active' | 'space-changed'

type NativeFloatingPanelAddon = {
  configure: (handle: Buffer) => boolean
  orderFront: (handle: Buffer, makeKey?: boolean) => boolean
  isAppFrontmost: () => boolean
  startWorkspaceMonitor: (listener: (event: string) => void) => boolean
  openFilePanel?: (
    handle: Buffer | null,
    title: string,
    callback: (paths: string[]) => void
  ) => boolean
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

/** Open a centered floating NSOpenPanel so attachment picking is never clipped as a right-edge sheet. */
export function openMacFloatingFilePanel(
  win: BrowserWindow | null,
  title = '选择附件'
): Promise<string[] | null> {
  const addon = loadFloatingPanelAddon()
  if (!addon || typeof addon.openFilePanel !== 'function') {
    return Promise.resolve(null)
  }
  const openPanel = addon.openFilePanel
  const handle = win && !win.isDestroyed() ? win.getNativeWindowHandle() : null
  return new Promise((resolve) => {
    try {
      const started = openPanel(handle, title, (paths) => {
        resolve(Array.isArray(paths) ? paths : [])
      })
      if (!started) {
        resolve([])
      }
    } catch {
      resolve(null)
    }
  })
}
