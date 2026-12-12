import { BrowserWindow } from 'electron'
import {
  clearOutsideCaptureUIRendererWebContentsId,
  setOutsideCaptureUIRendererWebContentsId
} from '../ipc/ui'
import {
  clearOutsideCaptureClipboardWebContentsId,
  setOutsideCaptureClipboardWebContentsId
} from '../window/clipboard/clipboard-ipc-sender-trust'
import { desktopPreloadPath } from '../window/desktop-bundle-paths'
import { installLazyEditableContextMenu } from '../window/editing/lazy-editable-context-menu'
import { sharedPreloadWindowArguments } from '../window/shared-preload-window-arguments'
import {
  attachCaptureCloseGuards,
  configureMacFloatingPanel,
  loadCaptureSurface,
  orderMacFloatingPanelFront
} from './macos-floating-panel'

export function applyMacDesktopFloatPolicy(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'status', 1)
  win.setFullScreenable(false)
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true
  })
  configureMacFloatingPanel(win)
}

export function presentCaptureOverlay(
  win: BrowserWindow,
  target: Electron.Rectangle,
  makeKey: boolean
): void {
  applyMacDesktopFloatPolicy(win)
  const current = win.getBounds()
  if (
    current.x !== target.x ||
    current.y !== target.y ||
    current.width !== target.width ||
    current.height !== target.height
  ) {
    win.setBounds(target, false)
  }
  if (makeKey) {
    win.show()
    if (!orderMacFloatingPanelFront(win, true)) {
      win.focus()
    }
    return
  }
  if (!win.isVisible()) {
    win.showInactive()
  }
  orderMacFloatingPanelFront(win, false)
}

export function createCaptureBrowserWindow(options: {
  bounds: Electron.Rectangle
  isQuitting: () => boolean
  onCollapse: () => void
  onHide: () => void
  onReady: (win: BrowserWindow) => void
  onClosed: (win: BrowserWindow) => void
}): BrowserWindow {
  const win = new BrowserWindow({
    ...options.bounds,
    frame: false,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    hasShadow: false,
    transparent: true,
    acceptFirstMouse: true,
    // On macOS, Electron's `type: 'panel'` creates ElectronNSPanel (NSWindowStyleMaskNonactivatingPanel
    // + CanJoinAllSpaces + FullScreenAuxiliary, without AppKit NSPanel's hidesOnDeactivate).
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: true,
      contextIsolation: true,
      additionalArguments: sharedPreloadWindowArguments()
    }
  })
  applyMacDesktopFloatPolicy(win)
  const captureWebContentsId = win.webContents.id
  setOutsideCaptureUIRendererWebContentsId(captureWebContentsId)
  setOutsideCaptureClipboardWebContentsId(captureWebContentsId)
  const editableContextMenu = installLazyEditableContextMenu(win, win.webContents)
  attachCaptureCloseGuards(win, {
    isQuitting: options.isQuitting,
    onCollapse: options.onCollapse,
    onHide: options.onHide
  })
  win.webContents.once('did-finish-load', () => options.onReady(win))
  win.on('closed', () => {
    editableContextMenu.dispose()
    clearOutsideCaptureUIRendererWebContentsId(captureWebContentsId)
    clearOutsideCaptureClipboardWebContentsId(captureWebContentsId)
    options.onClosed(win)
  })
  loadCaptureSurface(win)
  return win
}
