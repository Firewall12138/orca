import { app, BrowserWindow, type WebContents } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { createCaptureBrowserWindow, presentCaptureOverlay } from './capture-window-factory'
import {
  computeOutsideCaptureBounds,
  isMacOrcaAppFrontmost,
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
let captureModalDepth = 0
let modalDismissGraceUntil = 0
const watchedWindows = new WeakSet<BrowserWindow>()
let reconcileTimer: ReturnType<typeof setInterval> | null = null

function isCaptureModalProtected(): boolean {
  return captureModalDepth > 0 || Date.now() < modalDismissGraceUntil
}

export function isOutsideCaptureRenderer(sender: WebContents): boolean {
  return Boolean(
    captureWindow &&
    !captureWindow.isDestroyed() &&
    !captureWindow.webContents.isDestroyed() &&
    captureWindow.webContents === sender
  )
}

/** Keeps the floating capture panel expanded and visible across native modal dialogs such as NSOpenPanel. */
export async function withOutsideCaptureModalGuard<T>(
  task: (win: BrowserWindow | null) => Promise<T>
): Promise<T> {
  captureModalDepth += 1
  manualRevealPinned = true
  captureExpanded = true
  try {
    return await task(captureWindow && !captureWindow.isDestroyed() ? captureWindow : null)
  } finally {
    captureModalDepth = Math.max(0, captureModalDepth - 1)
    modalDismissGraceUntil = Date.now() + 900
    if (captureWindow && !captureWindow.isDestroyed() && captureExpanded) {
      notifyCaptureExpanded(captureWindow, true)
      showCaptureOverlay(captureWindow, true, false)
      setTimeout(() => {
        if (captureWindow && !captureWindow.isDestroyed() && captureExpanded) {
          showCaptureOverlay(captureWindow, true, false)
        }
      }, 160)
    }
  }
}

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
  presentCaptureOverlay(win, computeCaptureBounds(captureExpanded, followCursor), makeKey)
}

function createCaptureWindow(): BrowserWindow {
  captureReady = false
  return createCaptureBrowserWindow({
    bounds: computeCaptureBounds(false, true),
    isQuitting: () => appQuitting,
    onCollapse: () => setOutsideCaptureExpanded(false),
    onHide: () => hideOutsideCaptureWindow(),
    onReady: (win) => {
      captureReady = true
      notifyCaptureExpanded(win, captureExpanded)
      if (!win.isDestroyed() && (!isOrcaActivelyInForeground() || manualRevealPinned)) {
        void syncOutsideCaptureWindowVisibility(false)
      }
    },
    onClosed: (win) => {
      if (captureWindow === win) {
        captureWindow = null
        captureReady = false
      }
    }
  })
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
  if (!state.outsideCaptureEnabled) {
    hideOutsideCaptureWindow()
    return
  }
  if (isCaptureModalProtected()) {
    return
  }
  if (orcaHasFocus && !manualRevealPinned) {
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
      if (isCaptureModalProtected()) {
        return
      }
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
    if (isCaptureModalProtected()) {
      return
    }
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
    if (isCaptureModalProtected()) {
      return
    }
    if (win !== captureWindow) {
      manualRevealPinned = false
      void syncOutsideCaptureWindowVisibility(true)
    }
  })
  app.on('browser-window-created', (_event, win) => attachWindowWatchers(win))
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
