import { screen, type BrowserWindow, type WebContents } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import {
  createCaptureBrowserWindow,
  focusMainWindowAndOpenBoard,
  hasVisibleNonCaptureWindow,
  installCaptureWindowEnvironmentWatchers,
  isOrcaActivelyInForeground as checkOrcaActivelyInForeground,
  presentCaptureOverlay,
  sendCaptureExpandedState
} from './capture-window-factory'
import {
  computeCustomYRatioForWorkArea,
  computeOutsideCaptureBounds,
  isCaptureOnDifferentDisplayThanCursor,
  startMacWorkspaceMonitor
} from './macos-floating-panel'
import { orchestrationBoardStore } from './orchestration-board-store'

const OPEN_BOARD_CHANNEL = 'orchestrationBoard:openMainBoard'
const CAPTURE_EXPANDED_CHANNEL = 'orchestrationBoard:captureExpandedChanged'

let captureWindow: BrowserWindow | null = null
let watchersInstalled = false
let captureExpanded = false
let customCaptureYRatio: number | null = null
let manualRevealPinned = false
let captureReady = false
let appQuitting = false
let captureModalDepth = 0
let modalDismissGraceUntil = 0
let reconcileTimer: ReturnType<typeof setInterval> | null = null

const isCaptureModalProtected = () => captureModalDepth > 0 || Date.now() < modalDismissGraceUntil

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
      sendCaptureExpandedState(captureWindow, CAPTURE_EXPANDED_CHANNEL, true)
      showCaptureOverlay(captureWindow, true, false)
      setTimeout(() => {
        if (captureWindow && !captureWindow.isDestroyed() && captureExpanded) {
          showCaptureOverlay(captureWindow, true, false)
        }
      }, 160)
    }
  }
}

const computeCaptureBounds = (expanded: boolean, followCursor = false): Electron.Rectangle =>
  computeOutsideCaptureBounds({
    expanded,
    followCursor,
    customYRatio: customCaptureYRatio,
    currentWindow: captureWindow
  })

function showCaptureOverlay(
  win: BrowserWindow,
  makeKey: boolean,
  followCursor: boolean,
  reapplyPolicy = false
): void {
  presentCaptureOverlay(
    win,
    computeCaptureBounds(captureExpanded, followCursor),
    makeKey,
    reapplyPolicy
  )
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
      sendCaptureExpandedState(win, CAPTURE_EXPANDED_CHANNEL, captureExpanded)
      if (
        !win.isDestroyed() &&
        (!checkOrcaActivelyInForeground(captureWindow) || manualRevealPinned)
      ) {
        void syncOutsideCaptureWindowVisibility(false)
      }
    },
    onRenderProcessGone: (win) => {
      if (appQuitting) {
        return
      }
      if (captureWindow === win) {
        captureWindow = null
        captureReady = false
      }
      if (!win.isDestroyed()) {
        win.destroy()
      }
      setTimeout(() => {
        if (!appQuitting && !checkOrcaActivelyInForeground(captureWindow)) {
          void syncOutsideCaptureWindowVisibility(false)
        }
      }, 400)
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
  const area = screen.getDisplayMatching(current).workArea
  customCaptureYRatio = computeCustomYRatioForWorkArea(
    area,
    captureExpanded,
    current.y + Math.round(deltaY)
  )
  captureWindow.setBounds(computeCaptureBounds(captureExpanded), false)
}

export async function revealOutsideCaptureNow(expanded = false): Promise<void> {
  if (isBackgroundLaunch()) {
    return
  }
  const state = await orchestrationBoardStore.getState()
  if (!state.outsideCaptureEnabled) {
    hideOutsideCaptureWindow()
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
  sendCaptureExpandedState(captureWindow, CAPTURE_EXPANDED_CHANNEL, captureExpanded)
  showCaptureOverlay(captureWindow, expanded, true, true)
}

export function setOutsideCaptureExpanded(expanded: boolean): void {
  captureExpanded = expanded
  if (!captureWindow || captureWindow.isDestroyed()) {
    return
  }
  sendCaptureExpandedState(captureWindow, CAPTURE_EXPANDED_CHANNEL, expanded)
  showCaptureOverlay(captureWindow, expanded, false)
}

export function focusMainOrcaAndOpenBoard(): void {
  hideOutsideCaptureWindow()
  focusMainWindowAndOpenBoard(captureWindow, OPEN_BOARD_CHANNEL)
}

export function hideOutsideCaptureWindow(): void {
  captureExpanded = false
  manualRevealPinned = false
  if (captureWindow && !captureWindow.isDestroyed()) {
    sendCaptureExpandedState(captureWindow, CAPTURE_EXPANDED_CHANNEL, false)
    captureWindow.setBounds(computeCaptureBounds(false), false)
    captureWindow.hide()
  }
}

export async function syncOutsideCaptureWindowVisibility(
  orcaHasFocus: boolean,
  options?: { followCursor?: boolean; reapplyPolicy?: boolean }
): Promise<void> {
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
  // Collapsed pill follows the cursor's active monitor; expanded composer stays anchored while typing.
  const shouldFollowCursor =
    options?.followCursor ?? (!captureWindow.isVisible() || !captureExpanded)
  showCaptureOverlay(captureWindow, false, shouldFollowCursor, options?.reapplyPolicy ?? false)
}

export function installOutsideCaptureFocusWatchers(): void {
  if (watchersInstalled || isBackgroundLaunch()) {
    return
  }
  watchersInstalled = true
  const scheduleBlurCheck = () => {
    setTimeout(() => {
      if (!isCaptureModalProtected() && !checkOrcaActivelyInForeground(captureWindow)) {
        manualRevealPinned = false
        void syncOutsideCaptureWindowVisibility(false)
      }
    }, 100)
  }
  const reapplyBackgroundOverlay = () => {
    if (!checkOrcaActivelyInForeground(captureWindow)) {
      void syncOutsideCaptureWindowVisibility(false, {
        followCursor: !captureExpanded,
        reapplyPolicy: true
      })
    }
  }
  startMacWorkspaceMonitor((event) => {
    if (isCaptureModalProtected()) {
      return
    }
    if (event === 'other-active') {
      manualRevealPinned = false
      void syncOutsideCaptureWindowVisibility(false, { followCursor: !captureExpanded })
    } else if (event === 'space-changed') {
      reapplyBackgroundOverlay()
    } else if (event === 'orca-active') {
      const hasMain = hasVisibleNonCaptureWindow(captureWindow)
      if (hasMain) {
        manualRevealPinned = false
      }
      void syncOutsideCaptureWindowVisibility(hasMain)
    }
  })
  installCaptureWindowEnvironmentWatchers({
    getCaptureWindow: () => captureWindow,
    onBlurOrHide: scheduleBlurCheck,
    onNonCaptureFocus: () => {
      if (isCaptureModalProtected()) {
        return
      }
      manualRevealPinned = false
      void syncOutsideCaptureWindowVisibility(true)
    },
    onTopologyChanged: reapplyBackgroundOverlay,
    onBeforeQuit: () => {
      appQuitting = true
      if (reconcileTimer) {
        clearInterval(reconcileTimer)
        reconcileTimer = null
      }
      if (captureWindow && !captureWindow.isDestroyed()) {
        captureWindow.destroy()
        captureWindow = null
      }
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
    if (isCaptureModalProtected() || checkOrcaActivelyInForeground(captureWindow)) {
      return
    }
    if (!captureWindow || captureWindow.isDestroyed() || !captureWindow.isVisible()) {
      void syncOutsideCaptureWindowVisibility(false)
      return
    }
    if (!captureExpanded && isCaptureOnDifferentDisplayThanCursor(captureWindow)) {
      void syncOutsideCaptureWindowVisibility(false, { followCursor: true })
    }
  }, 750)
  orchestrationBoardStore.onChanged((next) => {
    if (!next.outsideCaptureEnabled) {
      hideOutsideCaptureWindow()
    } else if (!checkOrcaActivelyInForeground(captureWindow)) {
      void syncOutsideCaptureWindowVisibility(false)
    }
  })
}
