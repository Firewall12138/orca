import { app, BrowserWindow, screen } from 'electron'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { desktopPreloadPath, desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { sharedPreloadWindowArguments } from '../window/shared-preload-window-arguments'
import { orchestrationBoardStore } from './orchestration-board-store'

const CAPTURE_WIDTH = 368
const CAPTURE_HEIGHT = 172

let captureWindow: BrowserWindow | null = null
let watchersInstalled = false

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

function createCaptureWindow(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea
  const x = Math.max(area.x + 16, area.x + area.width - CAPTURE_WIDTH - 20)
  const y = Math.max(area.y + 48, area.y + Math.round((area.height - CAPTURE_HEIGHT) / 2))
  const win = new BrowserWindow({
    x,
    y,
    width: CAPTURE_WIDTH,
    height: CAPTURE_HEIGHT,
    frame: false,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    transparent: false,
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: false,
      contextIsolation: true,
      additionalArguments: sharedPreloadWindowArguments()
    }
  })
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.on('closed', () => {
    if (captureWindow === win) {
      captureWindow = null
    }
  })
  loadCaptureSurface(win)
  return win
}

export function hideOutsideCaptureWindow(): void {
  if (captureWindow && !captureWindow.isDestroyed()) {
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
  orchestrationBoardStore.onChanged((next) => {
    if (!next.outsideCaptureEnabled) {
      hideOutsideCaptureWindow()
    }
  })
}
