import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import type { KeybindingInput, KeybindingOverrides } from '../../../../shared/keybindings/types'
export { assembleSubtaskLaunchPrompt } from '../../../../shared/orchestration-board/orchestration-board-prompt'

export const TOGGLE_ORCHESTRATION_BOARD_EVENT = 'orca:toggle-orchestration-board'
export const OPEN_ORCHESTRATION_INBOX_EVENT = 'orca:open-orchestration-inbox'
export const TOGGLE_ORCHESTRATION_INBOX_EVENT = 'orca:toggle-orchestration-inbox'

let activeOverlayCloseHandler: (() => boolean) | null = null

export function registerOrchestrationOverlayCloseHandler(handler: (() => boolean) | null): void {
  activeOverlayCloseHandler = handler
}

/** Closes the topmost open Orchestration Board or Inbox overlay on Cmd/Ctrl+W without closing workspace tabs. */
export function tryCloseOpenOrchestrationOverlay(): boolean {
  return activeOverlayCloseHandler?.() === true
}

/** Handles customizable board/inbox toggle chords and Cmd/Ctrl+W closing open overlays before workspace tabs. */
export function handleOrchestrationGlobalShortcut(
  input: KeybindingInput,
  platform: NodeJS.Platform,
  keybindings: KeybindingOverrides,
  modalShown: boolean
): boolean {
  if (
    !modalShown &&
    keybindingMatchesAction('tab.close', input, platform, keybindings, { context: 'app' }) &&
    tryCloseOpenOrchestrationOverlay()
  ) {
    return true
  }
  if (keybindingMatchesAction('orchestrationBoard.toggle', input, platform, keybindings)) {
    window.dispatchEvent(new CustomEvent(TOGGLE_ORCHESTRATION_BOARD_EVENT))
    return true
  }
  if (keybindingMatchesAction('orchestrationInbox.toggle', input, platform, keybindings)) {
    window.dispatchEvent(new CustomEvent(TOGGLE_ORCHESTRATION_INBOX_EVENT))
    return true
  }
  return false
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
}

export function isOrchestrationBoardShortcut(event: KeyboardEvent): boolean {
  const mod = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k'
}
