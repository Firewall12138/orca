import { registerAppWindow } from '../window/app-window-registry'
import { app, BrowserWindow, powerMonitor, screen } from 'electron'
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
  isMacOrcaAppFrontmost,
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
  makeKey: boolean,
  reapplyPolicy = false
): void {
  const current = win.getBounds()
  const boundsChanged =
    current.x !== target.x ||
    current.y !== target.y ||
    current.width !== target.width ||
    current.height !== target.height
  const wasVisible = win.isVisible()
  if (reapplyPolicy || !wasVisible) {
    applyMacDesktopFloatPolicy(win)
  }
  if (boundsChanged) {
    win.setBounds(target, false)
  }
  if (makeKey) {
    win.show()
    if (!orderMacFloatingPanelFront(win, true)) {
      win.focus()
    }
    return
  }
  if (!wasVisible) {
    win.showInactive()
  }
  if (!wasVisible || boundsChanged || reapplyPolicy) {
    orderMacFloatingPanelFront(win, false)
  }
}

export function createCaptureBrowserWindow(options: {
  bounds: Electron.Rectangle
  isQuitting: () => boolean
  onCollapse: () => void
  onHide: () => void
  onReady: (win: BrowserWindow) => void
  onRenderProcessGone?: (win: BrowserWindow) => void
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
  registerAppWindow(win, { kind: 'capture', restore: 'none' })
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
  win.webContents.on('render-process-gone', () => options.onRenderProcessGone?.(win))
  win.webContents.on('did-fail-load', () => options.onRenderProcessGone?.(win))
  win.on('closed', () => {
    editableContextMenu.dispose()
    clearOutsideCaptureUIRendererWebContentsId(captureWebContentsId)
    clearOutsideCaptureClipboardWebContentsId(captureWebContentsId)
    options.onClosed(win)
  })
  loadCaptureSurface(win)
  return win
}

export function hasVisibleNonCaptureWindow(captureWindow: BrowserWindow | null): boolean {
  return BrowserWindow.getAllWindows().some(
    (win) => win !== captureWindow && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
  )
}

export function isOrcaActivelyInForeground(captureWindow: BrowserWindow | null): boolean {
  if (!hasVisibleNonCaptureWindow(captureWindow)) {
    return false
  }
  const nativeFront = isMacOrcaAppFrontmost()
  if (nativeFront !== null) {
    return nativeFront
  }
  const focused = BrowserWindow.getFocusedWindow()
  return Boolean(focused && focused !== captureWindow)
}

export function sendCaptureExpandedState(
  win: BrowserWindow | null,
  channel: string,
  expanded: boolean
): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, expanded)
  }
}

export function focusMainWindowAndOpenBoard(
  captureWindow: BrowserWindow | null,
  openBoardChannel: string
): void {
  const mainWin = BrowserWindow.getAllWindows().find(
    (win) => win !== captureWindow && !win.isDestroyed() && !win.webContents.isDestroyed()
  )
  if (!mainWin) {
    return
  }
  if (mainWin.isMinimized()) {
    mainWin.restore()
  }
  mainWin.show()
  mainWin.focus()
  if (process.platform === 'darwin') {
    app.focus({ steal: true })
  }
  mainWin.webContents.send(openBoardChannel)
}

export function installCaptureWindowEnvironmentWatchers(callbacks: {
  getCaptureWindow: () => BrowserWindow | null
  onBlurOrHide: () => void
  onNonCaptureFocus: () => void
  onTopologyChanged: () => void
  onBeforeQuit: () => void
}): void {
  const watched = new WeakSet<BrowserWindow>()
  const attach = (win: BrowserWindow) => {
    if (win === callbacks.getCaptureWindow() || watched.has(win)) {
      return
    }
    watched.add(win)
    win.on('minimize', callbacks.onBlurOrHide)
    win.on('hide', callbacks.onBlurOrHide)
    win.on('closed', callbacks.onBlurOrHide)
  }
  for (const existing of BrowserWindow.getAllWindows()) {
    attach(existing)
  }
  app.on('browser-window-blur', callbacks.onBlurOrHide)
  app.on('browser-window-focus', (_event, win) => {
    if (win !== callbacks.getCaptureWindow()) {
      callbacks.onNonCaptureFocus()
    }
  })
  app.on('browser-window-created', (_event, win) => attach(win))
  screen.on('display-added', callbacks.onTopologyChanged)
  screen.on('display-removed', callbacks.onTopologyChanged)
  screen.on('display-metrics-changed', callbacks.onTopologyChanged)
  powerMonitor.on('resume', callbacks.onTopologyChanged)
  app.on('before-quit', () => {
    screen.removeListener('display-added', callbacks.onTopologyChanged)
    screen.removeListener('display-removed', callbacks.onTopologyChanged)
    screen.removeListener('display-metrics-changed', callbacks.onTopologyChanged)
    powerMonitor.removeListener('resume', callbacks.onTopologyChanged)
    callbacks.onBeforeQuit()
  })
}
