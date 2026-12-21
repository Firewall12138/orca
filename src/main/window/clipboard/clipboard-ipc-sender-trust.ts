import { isOutsideCaptureRenderer } from '../../orchestration-board/capture-renderer-trust'
export {
  setOutsideCaptureRendererId as setOutsideCaptureClipboardWebContentsId,
  clearOutsideCaptureRendererId as clearOutsideCaptureClipboardWebContentsId
} from '../../orchestration-board/capture-renderer-trust'
import type { IpcMainInvokeEvent } from 'electron'
import { isFullTrustRendererSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { senderIs } from '../app-window-registry'

export function isTrustedClipboardSender(event: IpcMainInvokeEvent): boolean {
  return isFullTrustRendererSender(event.sender)
}

export function assertTrustedClipboardSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedClipboardSender(event)) {
    throw new Error('Unauthorized clipboard IPC sender')
  }
}

export function assertTrustedClipboardTextSender(event: IpcMainInvokeEvent): void {
  // Dashboard popouts need text clipboard authority only; never extend it to images, files or remote operations.
  if (
    !isTrustedClipboardSender(event) &&
    !senderIs(event.sender, 'dashboard') &&
    !isOutsideCaptureRenderer(event.sender)
  ) {
    throw new Error('Unauthorized clipboard IPC sender')
  }
}
