import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { isTrustedMainRendererSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { isDashboardPopoutRenderer } from '../dashboard-popout-window'

let trustedClipboardRendererWebContentsId: number | null = null
let outsideCaptureClipboardWebContentsId: number | null = null

export function setTrustedClipboardRendererWebContentsId(webContentsId: number | null): void {
  trustedClipboardRendererWebContentsId = webContentsId
}

export function setOutsideCaptureClipboardWebContentsId(webContentsId: number | null): void {
  outsideCaptureClipboardWebContentsId = webContentsId
}

export function clearOutsideCaptureClipboardWebContentsId(webContentsId: number): void {
  if (outsideCaptureClipboardWebContentsId === webContentsId) {
    outsideCaptureClipboardWebContentsId = null
  }
}

export function isTrustedClipboardSender(event: IpcMainInvokeEvent): boolean {
  return isTrustedClipboardRenderer(event.sender)
}

export function assertTrustedClipboardSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedClipboardSender(event)) {
    throw new Error('Unauthorized clipboard IPC sender')
  }
}

export function assertTrustedClipboardTextSender(event: IpcMainInvokeEvent): void {
  // Dashboard popouts and the floating capture panel need text clipboard authority only.
  if (
    !isTrustedClipboardRenderer(event.sender) &&
    !isDashboardPopoutRenderer(event.sender) &&
    !isOutsideCaptureClipboardRenderer(event.sender)
  ) {
    throw new Error('Unauthorized clipboard IPC sender')
  }
}

function isTrustedClipboardRenderer(sender: WebContents): boolean {
  return isTrustedMainRendererSender(sender, trustedClipboardRendererWebContentsId)
}

function isOutsideCaptureClipboardRenderer(sender: WebContents): boolean {
  return isTrustedMainRendererSender(sender, outsideCaptureClipboardWebContentsId)
}
