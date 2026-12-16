import { useSyncExternalStore } from 'react'
import {
  relayKey,
  type RelayItem,
  type SessionRelay
} from '../../../../shared/orchestration-board/orchestration-relay-projection'
import { boardPreview } from '../../../../shared/orchestration-board/orchestration-instructions'
import type { QueuedMessageCard } from '../../../../shared/agent-session/view/structured-agent-session-queued-cards'

export type RelayAction =
  | { type: 'add'; taskId: string }
  | { type: 'urgent'; taskId: string; instructionId?: string }
  | { type: 'urgent_native'; taskId: string; messageId: string; title: string; text: string }

type NativePreview = {
  source: symbol
  items: readonly RelayItem[]
  remove?: (messageId: string) => Promise<unknown>
}

const listeners = new Set<() => void>()
const nativePreviews = new Map<string, NativePreview>()
const empty: readonly RelayItem[] = []
let sessions: ReadonlyMap<string, SessionRelay> = new Map()
let dispatch: ((action: RelayAction) => void) | null = null

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function bindRelayActions(handler: (action: RelayAction) => void): () => void {
  dispatch = handler
  return () => {
    if (dispatch === handler) {
      dispatch = null
    }
  }
}

export function requestRelayAction(action: RelayAction): void {
  dispatch?.(action)
}

export function publishBoardRelays(next: ReadonlyMap<string, SessionRelay>): void {
  sessions = next
  notify()
}

export function useSessionRelay(worktreeId: string | null, sessionId: string) {
  const key = worktreeId ? relayKey(worktreeId, sessionId) : null
  return useSyncExternalStore(subscribe, () => (key ? sessions.get(key) : undefined))
}

// Host-owned cards are display-only: mirroring them into persistent instructions would send twice.
export function publishNativeQueue(
  taskId: string,
  cards: readonly QueuedMessageCard[],
  remove?: (messageId: string) => Promise<unknown>
): () => void {
  const source = Symbol()
  const items: RelayItem[] = []
  for (const card of cards) {
    if (card.state !== 'waiting' || card.from || card.hold === 'sending') {
      continue
    }
    const rawText = (card.displayText ?? card.text).trim()
    const title = boardPreview(card.displayText ?? card.text)
      .replace(/\s+/g, ' ')
      .slice(0, 120)
    items.push({
      kind: 'native',
      id: card.messageId,
      ownerId: taskId,
      title: title || '附件消息',
      ...(rawText ? { detail: rawText } : {})
    })
  }
  if (items.length) {
    nativePreviews.set(taskId, { source, items, remove })
    notify()
  }
  return () => {
    if (nativePreviews.get(taskId)?.source === source) {
      nativePreviews.delete(taskId)
      notify()
    }
  }
}

/** Remove a native queued message from its mounted chat session when promoted to an urgent parallel chat. */
export async function removeNativeQueuedMessage(
  taskId: string,
  messageId: string
): Promise<boolean> {
  const remover = nativePreviews.get(taskId)?.remove
  if (!remover) {
    return false
  }
  try {
    await remover(messageId)
    return true
  } catch {
    return false
  }
}

export function useNativeQueuePreview(taskId: string) {
  return useSyncExternalStore(subscribe, () => nativePreviews.get(taskId)?.items ?? empty)
}
