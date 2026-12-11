import { app, BrowserWindow, screen } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { desktopPreloadPath, desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { sharedPreloadWindowArguments } from '../window/shared-preload-window-arguments'
import { orchestrationBoardStore } from './orchestration-board-store'

const PILL_WIDTH = 56
const PILL_HEIGHT = 148
const EXPANDED_WIDTH = 384
const EXPANDED_HEIGHT = 236
const OPEN_BOARD_CHANNEL = 'orchestrationBoard:openMainBoard'

let captureWindow: BrowserWindow | null = null
let watchersInstalled = false
let captureExpanded = false
let customCaptureY: number | null = null
let manualRevealPinned = false
const watchedWindows = new WeakSet<BrowserWindow>()

function loadCaptureSurface(win: BrowserWindow): void {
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

function resolveDisplayWorkArea(followCursor: boolean): Electron.Rectangle {
  if (followCursor) {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    } catch {
      // Fallback to primary display.
    }
  }
  if (captureWindow && !captureWindow.isDestroyed()) {
    try {
      return screen.getDisplayMatching(captureWindow.getBounds()).workArea
    } catch {
      // Fallback to primary display.
    }
  }
  return screen.getPrimaryDisplay().workArea
}

function computeCaptureBounds(
  expanded: boolean,
  followCursor = false
): {
  x: number
  y: number
  width: number
  height: number
} {
  const area = resolveDisplayWorkArea(followCursor)
  const width = expanded ? EXPANDED_WIDTH : PILL_WIDTH
  const height = expanded ? EXPANDED_HEIGHT : PILL_HEIGHT
  const marginRight = expanded ? 12 : 0
  const x = Math.max(area.x + 8, area.x + area.width - width - marginRight)
  const defaultY = area.y + Math.round((area.height - height) / 2)
  const rawY = customCaptureY ?? defaultY
  const y = Math.min(Math.max(area.y + 36, rawY), area.y + area.height - height - 24)
  return { x, y, width, height }
}

function applyMacDesktopFloatPolicy(win: BrowserWindow): void {
  // Standard frameless window (never `type: 'panel'`, whose macOS NSPanel hidesOnDeactivate hides it outside Orca).
  win.setAlwaysOnTop(true, 'status', 1)
  win.setFullScreenable(false)
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true
  })
}

function createCaptureWindow(): BrowserWindow {
  const bounds = computeCaptureBounds(false, true)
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
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: false,
      contextIsolation: true,
      additionalArguments: sharedPreloadWindowArguments()
    }
  })
  applyMacDesktopFloatPolicy(win)
  win.on('closed', () => {
    if (captureWindow === win) {
      captureWindow = null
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
      captureWindow?.once('ready-to-show', () => resolve())
      setTimeout(resolve, 600)
    })
  }
  applyMacDesktopFloatPolicy(captureWindow)
  captureWindow.setBounds(computeCaptureBounds(captureExpanded, true), false)
  captureWindow.showInactive()
  if (expanded) {
    captureWindow.focus()
  }
}

export function setOutsideCaptureExpanded(expanded: boolean): void {
  captureExpanded = expanded
  if (!captureWindow || captureWindow.isDestroyed()) {
    return
  }
  applyMacDesktopFloatPolicy(captureWindow)
  captureWindow.setBounds(computeCaptureBounds(expanded), false)
  if (expanded) {
    captureWindow.show()
    captureWindow.focus()
  }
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
    captureWindow.once('ready-to-show', () => {
      const focused = BrowserWindow.getFocusedWindow()
      if ((!focused || manualRevealPinned) && captureWindow && !captureWindow.isDestroyed()) {
        applyMacDesktopFloatPolicy(captureWindow)
        captureWindow.setBounds(computeCaptureBounds(captureExpanded, true), false)
        captureWindow.showInactive()
      }
    })
    return
  }
  applyMacDesktopFloatPolicy(captureWindow)
  captureWindow.setBounds(computeCaptureBounds(captureExpanded, !captureWindow.isVisible()), false)
  if (!captureWindow.isVisible()) {
    captureWindow.showInactive()
  }
}

export function installOutsideCaptureFocusWatchers(): void {
  if (watchersInstalled || isBackgroundLaunch()) {
    return
  }
  watchersInstalled = true
  const scheduleBlurCheck = () => {
    setTimeout(() => {
      const focused = BrowserWindow.getFocusedWindow()
      if (!focused) {
        manualRevealPinned = false
        void syncOutsideCaptureWindowVisibility(false)
      }
    }, 120)
  }
  const attachWindowWatchers = (win: BrowserWindow) => {
    if (win === captureWindow || watchedWindows.has(win)) {
      return
    }
    watchedWindows.add(win)
    win.on('minimize', scheduleBlurCheck)
    win.on('hide', scheduleBlurCheck)
  }
  for (const existing of BrowserWindow.getAllWindows()) {
    attachWindowWatchers(existing)
  }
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
    if (captureWindow && !captureWindow.isDestroyed()) {
      captureWindow.destroy()
      captureWindow = null
    }
  })
  // Pre-warm the floating panel regardless of whether main window already existed.
  setTimeout(() => {
    void orchestrationBoardStore.getState().then((state) => {
      if (state.outsideCaptureEnabled && (!captureWindow || captureWindow.isDestroyed())) {
        captureWindow = createCaptureWindow()
        if (!BrowserWindow.getFocusedWindow()) {
          void syncOutsideCaptureWindowVisibility(false)
        }
      }
    })
  }, 1500)
  orchestrationBoardStore.onChanged((next) => {
    if (!next.outsideCaptureEnabled) {
      hideOutsideCaptureWindow()
    }
  })
}
