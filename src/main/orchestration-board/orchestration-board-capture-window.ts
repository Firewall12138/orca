import { app, BrowserWindow, screen } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { desktopPreloadPath, desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { sharedPreloadWindowArguments } from '../window/shared-preload-window-arguments'
import { orchestrationBoardStore } from './orchestration-board-store'

const PILL_WIDTH = 56
const PILL_HEIGHT = 128
const EXPANDED_WIDTH = 384
const EXPANDED_HEIGHT = 224
const OPEN_BOARD_CHANNEL = 'orchestrationBoard:openMainBoard'

let captureWindow: BrowserWindow | null = null
let watchersInstalled = false
let captureExpanded = false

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

function computeCaptureBounds(expanded: boolean): {
  x: number
  y: number
  width: number
  height: number
} {
  const area = screen.getPrimaryDisplay().workArea
  const width = expanded ? EXPANDED_WIDTH : PILL_WIDTH
  const height = expanded ? EXPANDED_HEIGHT : PILL_HEIGHT
  const marginRight = expanded ? 12 : 0
  const x = Math.max(area.x + 8, area.x + area.width - width - marginRight)
  const y = Math.max(area.y + 48, area.y + Math.round((area.height - height) / 2))
  return { x, y, width, height }
}

function createCaptureWindow(): BrowserWindow {
  const bounds = computeCaptureBounds(false)
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    transparent: true,
    acceptFirstMouse: true,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: false,
      contextIsolation: true,
      additionalArguments: sharedPreloadWindowArguments()
    }
  })
  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.on('closed', () => {
    if (captureWindow === win) {
      captureWindow = null
    }
  })
  loadCaptureSurface(win)
  return win
}

export function setOutsideCaptureExpanded(expanded: boolean): void {
  captureExpanded = expanded
  if (!captureWindow || captureWindow.isDestroyed()) {
    return
  }
  captureWindow.setBounds(computeCaptureBounds(expanded), false)
  if (expanded) {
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
  if (!state.outsideCaptureEnabled || orcaHasFocus) {
    hideOutsideCaptureWindow()
    return
  }
  if (!captureWindow || captureWindow.isDestroyed()) {
    captureWindow = createCaptureWindow()
  }
  captureWindow.setBounds(computeCaptureBounds(captureExpanded), false)
  if (!captureWindow.isVisible()) {
    captureWindow.showInactive()
  }
}

export function installOutsideCaptureFocusWatchers(): void {
  if (watchersInstalled || isBackgroundLaunch()) {
    return
  }
  watchersInstalled = true
  app.on('browser-window-blur', () => {
    setTimeout(() => {
      const focused = BrowserWindow.getFocusedWindow()
      const orcaFocused = Boolean(focused && focused !== captureWindow)
      if (!orcaFocused && focused !== captureWindow) {
        void syncOutsideCaptureWindowVisibility(false)
      }
    }, 120)
  })
  app.on('browser-window-focus', (_event, win) => {
    if (win !== captureWindow) {
      void syncOutsideCaptureWindowVisibility(true)
    }
  })
  if (process.platform === 'darwin') {
    app.on('browser-window-created', () => {
      setTimeout(() => {
        const focused = BrowserWindow.getFocusedWindow()
        if (!focused) {
          void syncOutsideCaptureWindowVisibility(false)
        }
      }, 400)
    })
  }
  orchestrationBoardStore.onChanged((next) => {
    if (!next.outsideCaptureEnabled) {
      hideOutsideCaptureWindow()
    }
  })
}
