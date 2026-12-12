import { app, BrowserWindow } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { desktopPreloadPath } from '../window/desktop-bundle-paths'
import { sharedPreloadWindowArguments } from '../window/shared-preload-window-arguments'
import {
  attachCaptureCloseGuards,
  computeOutsideCaptureBounds,
  configureMacFloatingPanel,
  isMacOrcaAppFrontmost,
  loadCaptureSurface,
  orderMacFloatingPanelFront,
  startMacWorkspaceMonitor
} from './macos-floating-panel'
import { orchestrationBoardStore } from './orchestration-board-store'

const OPEN_BOARD_CHANNEL = 'orchestrationBoard:openMainBoard'
const CAPTURE_EXPANDED_CHANNEL = 'orchestrationBoard:captureExpandedChanged'

let captureWindow: BrowserWindow | null = null
let watchersInstalled = false
let captureExpanded = false
let customCaptureY: number | null = null
let manualRevealPinned = false
let captureReady = false
let appQuitting = false
const watchedWindows = new WeakSet<BrowserWindow>()
let reconcileTimer: ReturnType<typeof setInterval> | null = null

function notifyCaptureExpanded(win: BrowserWindow | null, expanded: boolean): void {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(CAPTURE_EXPANDED_CHANNEL, expanded)
  }
}

function computeCaptureBounds(expanded: boolean, followCursor = false): Electron.Rectangle {
  return computeOutsideCaptureBounds({
    expanded,
    followCursor,
    customY: customCaptureY,
    currentWindow: captureWindow
  })
}

function applyMacDesktopFloatPolicy(win: BrowserWindow): void {
  win.setAlwaysOnTop(true, 'status', 1)
  win.setFullScreenable(false)
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true
  })
  configureMacFloatingPanel(win)
}

function hasVisibleNonCaptureWindow(): boolean {
  return BrowserWindow.getAllWindows().some(
    (win) => win !== captureWindow && !win.isDestroyed() && win.isVisible() && !win.isMinimized()
  )
}

function isOrcaActivelyInForeground(): boolean {
  if (!hasVisibleNonCaptureWindow()) {
    return false
  }
  const nativeFront = isMacOrcaAppFrontmost()
  if (nativeFront !== null) {
    return nativeFront
  }
  const focused = BrowserWindow.getFocusedWindow()
  return Boolean(focused && focused !== captureWindow)
}

function showCaptureOverlay(win: BrowserWindow, makeKey: boolean, followCursor: boolean): void {
  applyMacDesktopFloatPolicy(win)
  const target = computeCaptureBounds(captureExpanded, followCursor)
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

function createCaptureWindow(): BrowserWindow {
  const bounds = computeCaptureBounds(false, true)
  captureReady = false
  const win = new BrowserWindow({
    ...bounds,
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
  attachCaptureCloseGuards(win, {
    isQuitting: () => appQuitting,
    onCollapse: () => setOutsideCaptureExpanded(false),
    onHide: () => hideOutsideCaptureWindow()
  })
  win.webContents.once('did-finish-load', () => {
    captureReady = true
    notifyCaptureExpanded(win, captureExpanded)
    if (!win.isDestroyed() && (!isOrcaActivelyInForeground() || manualRevealPinned)) {
      void syncOutsideCaptureWindowVisibility(false)
    }
  })
  win.on('closed', () => {
    if (captureWindow === win) {
      captureWindow = null
      captureReady = false
    }
  })
  loadCaptureSurface(win)
  return win
}

export function moveOutsideCaptureY(deltaY: number): void {
  if (!captureWindow || captureWindow.isDestroyed()) {
    return
  }
  const current = captureWindow.getBounds()
  customCaptureY = current.y + Math.round(deltaY)
  captureWindow.setBounds(computeCaptureBounds(captureExpanded), false)
}

export async function revealOutsideCaptureNow(expanded = false): Promise<void> {
  if (isBackgroundLaunch()) {
    return
  }
  manualRevealPinned = true
  captureExpanded = expanded
  if (!captureWindow || captureWindow.isDestroyed()) {
    captureWindow = createCaptureWindow()
    await new Promise<void>((resolve) => {
      captureWindow?.webContents.once('did-finish-load', () => resolve())
      setTimeout(resolve, 1200)
    })
  }
  notifyCaptureExpanded(captureWindow, captureExpanded)
  showCaptureOverlay(captureWindow, expanded, true)
}

export function setOutsideCaptureExpanded(expanded: boolean): void {
  captureExpanded = expanded
  if (!captureWindow || captureWindow.isDestroyed()) {
    return
  }
  notifyCaptureExpanded(captureWindow, expanded)
  showCaptureOverlay(captureWindow, expanded, false)
}

export function focusMainOrcaAndOpenBoard(): void {
  hideOutsideCaptureWindow()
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
  mainWin.webContents.send(OPEN_BOARD_CHANNEL)
}

export function hideOutsideCaptureWindow(): void {
  captureExpanded = false
  manualRevealPinned = false
  if (captureWindow && !captureWindow.isDestroyed()) {
    notifyCaptureExpanded(captureWindow, false)
    captureWindow.setBounds(computeCaptureBounds(false), false)
    captureWindow.hide()
  }
}

export async function syncOutsideCaptureWindowVisibility(orcaHasFocus: boolean): Promise<void> {
  if (isBackgroundLaunch()) {
    hideOutsideCaptureWindow()
    return
  }
  const state = await orchestrationBoardStore.getState()
  if (!state.outsideCaptureEnabled || (orcaHasFocus && !manualRevealPinned)) {
    hideOutsideCaptureWindow()
    return
  }
  if (!captureWindow || captureWindow.isDestroyed()) {
    captureWindow = createCaptureWindow()
    return
  }
  if (!captureReady) {
    return
  }
  showCaptureOverlay(captureWindow, false, !captureWindow.isVisible())
}

export function installOutsideCaptureFocusWatchers(): void {
  if (watchersInstalled || isBackgroundLaunch()) {
    return
  }
  watchersInstalled = true
  const scheduleBlurCheck = () => {
    setTimeout(() => {
      if (!isOrcaActivelyInForeground()) {
        manualRevealPinned = false
        void syncOutsideCaptureWindowVisibility(false)
      }
    }, 100)
  }
  const attachWindowWatchers = (win: BrowserWindow) => {
    if (win === captureWindow || watchedWindows.has(win)) {
      return
    }
    watchedWindows.add(win)
    win.on('minimize', scheduleBlurCheck)
    win.on('hide', scheduleBlurCheck)
    win.on('closed', scheduleBlurCheck)
  }
  for (const existing of BrowserWindow.getAllWindows()) {
    attachWindowWatchers(existing)
  }
  startMacWorkspaceMonitor((event) => {
    if (event === 'other-active') {
      manualRevealPinned = false
      void syncOutsideCaptureWindowVisibility(false)
    } else if (event === 'space-changed') {
      if (!isOrcaActivelyInForeground()) {
        void syncOutsideCaptureWindowVisibility(false)
      }
    } else if (event === 'orca-active') {
      if (hasVisibleNonCaptureWindow()) {
        manualRevealPinned = false
        void syncOutsideCaptureWindowVisibility(true)
      } else {
        void syncOutsideCaptureWindowVisibility(false)
      }
    }
  })
  app.on('browser-window-blur', scheduleBlurCheck)
  app.on('browser-window-focus', (_event, win) => {
    if (win !== captureWindow) {
      manualRevealPinned = false
      void syncOutsideCaptureWindowVisibility(true)
    }
  })
  app.on('browser-window-created', (_event, win) => {
    attachWindowWatchers(win)
  })
  app.on('before-quit', () => {
    appQuitting = true
    if (reconcileTimer) {
      clearInterval(reconcileTimer)
      reconcileTimer = null
    }
    if (captureWindow && !captureWindow.isDestroyed()) {
      captureWindow.destroy()
      captureWindow = null
    }
  })
  // Pre-warm the floating panel and periodically reconcile OS visibility across Space/App transitions.
  setTimeout(() => {
    void orchestrationBoardStore.getState().then((state) => {
      if (state.outsideCaptureEnabled && (!captureWindow || captureWindow.isDestroyed())) {
        captureWindow = createCaptureWindow()
      }
    })
  }, 1000)
  reconcileTimer = setInterval(() => {
    if (!isOrcaActivelyInForeground() && (!captureWindow || !captureWindow.isVisible())) {
      void syncOutsideCaptureWindowVisibility(false)
    }
  }, 2500)
  orchestrationBoardStore.onChanged((next) => {
    if (!next.outsideCaptureEnabled) {
      hideOutsideCaptureWindow()
    } else if (!isOrcaActivelyInForeground()) {
      void syncOutsideCaptureWindowVisibility(false)
    }
  })
}
