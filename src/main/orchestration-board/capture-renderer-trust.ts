import { webContents, type WebContents } from 'electron'
import { pathToFileURL } from 'node:url'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import type { FullTrustRendererSender } from '../ipc/renderer-requests/main-renderer-sender-trust'

let captureRendererId: number | null = null

export function setOutsideCaptureRendererId(id: number | null): void {
  captureRendererId = id
}

export function clearOutsideCaptureRendererId(id: number): void {
  if (captureRendererId === id) {
    captureRendererId = null
  }
}

/** Capture gets only its explicit text and selection channels, never full renderer trust. */
export function isOutsideCaptureRenderer(sender: FullTrustRendererSender): boolean {
  if (
    captureRendererId === null ||
    sender.id !== captureRendererId ||
    sender.isDestroyed() ||
    sender.getType() !== 'window'
  ) {
    return false
  }
  try {
    const actual = new URL(sender.getURL())
    const expected = process.env.ELECTRON_RENDERER_URL
      ? new URL(`${process.env.ELECTRON_RENDERER_URL}/index.html`)
      : new URL(pathToFileURL(desktopRendererHtmlPath('index.html')).href)
    return (
      actual.protocol === expected.protocol &&
      actual.host === expected.host &&
      actual.pathname === expected.pathname &&
      actual.searchParams.get('surface') === 'orchestration-capture'
    )
  } catch {
    return false
  }
}

export function getOutsideCaptureRenderer(): WebContents | null {
  const sender = captureRendererId === null ? null : webContents.fromId(captureRendererId)
  return sender && isOutsideCaptureRenderer(sender) ? sender : null
}

export function sendToOutsideCaptureRenderer(channel: string, payload: unknown): void {
  try {
    getOutsideCaptureRenderer()?.send(channel, payload)
  } catch {
    // The floating panel may close during a store broadcast.
  }
}
