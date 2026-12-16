import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { replaceRecordEntries } from '@/store/record-transitions/keyed-record-transitions'
import { chatPaneAddressTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'

function relatedHiddenKeys(tabId: string): string[] {
  const keys = [tabId]
  const unified = useAppStore.getState().unifiedTabsByWorktree
  for (const list of Object.values(unified)) {
    const found = list.find(
      (tab) =>
        tab.contentType === 'agent-session' &&
        (tab.id === tabId || chatPaneAddressTabId(tab.entityId) === tabId)
    )
    if (found) {
      keys.push(found.id, chatPaneAddressTabId(found.entityId))
      break
    }
  }
  return keys
}

const STORAGE_KEY = 'orca-hidden-chat-tab-views-v1'
const MAX_PERSISTED_IDS = 300

const listeners = new Set<() => void>()
let hiddenIds: ReadonlySet<string> = readPersistedIds()

function readPersistedIds(): ReadonlySet<string> {
  if (typeof window === 'undefined') {
    return new Set()
  }
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]') as unknown
    if (Array.isArray(raw)) {
      return new Set(
        raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      )
    }
  } catch {
    // Ignore malformed localStorage state.
  }
  return new Set()
}

function persistIds(next: ReadonlySet<string>): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    const list = [...next].slice(-MAX_PERSISTED_IDS)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable.
  }
}

function commitHiddenIds(next: ReadonlySet<string>): void {
  hiddenIds = next
  persistIds(next)
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): ReadonlySet<string> {
  return hiddenIds
}

export function useHiddenChatTabIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useIsChatTabHidden(
  tabId: string | null | undefined,
  altTabId?: string | null
): boolean {
  const current = useHiddenChatTabIds()
  return Boolean((tabId && current.has(tabId)) || (altTabId && current.has(altTabId)))
}

export function isChatTabViewHidden(tabId: string | null | undefined): boolean {
  return Boolean(tabId && hiddenIds.has(tabId))
}

export function unhideChatTabView(tabId: string | null | undefined): void {
  if (!tabId) {
    return
  }
  const keys = relatedHiddenKeys(tabId)
  if (!keys.some((key) => hiddenIds.has(key))) {
    return
  }
  const next = new Set(hiddenIds)
  for (const key of keys) {
    next.delete(key)
  }
  commitHiddenIds(next)
}

export function clearHiddenChatTabView(tabId: string | null | undefined): void {
  unhideChatTabView(tabId)
}

function pickNextVisibleTabId(
  tabOrder: readonly string[],
  recentTabIds: readonly string[],
  closingTabId: string,
  hidden: ReadonlySet<string>
): string | null {
  const visibleSet = new Set(tabOrder.filter((id) => id !== closingTabId && !hidden.has(id)))
  for (let i = recentTabIds.length - 1; i >= 0; i -= 1) {
    const candidate = recentTabIds[i]
    if (candidate && visibleSet.has(candidate)) {
      return candidate
    }
  }
  const idx = tabOrder.indexOf(closingTabId)
  if (idx !== -1) {
    for (let i = idx + 1; i < tabOrder.length; i += 1) {
      const candidate = tabOrder[i]
      if (candidate && visibleSet.has(candidate)) {
        return candidate
      }
    }
    for (let i = idx - 1; i >= 0; i -= 1) {
      const candidate = tabOrder[i]
      if (candidate && visibleSet.has(candidate)) {
        return candidate
      }
    }
  }
  for (const id of tabOrder) {
    if (visibleSet.has(id)) {
      return id
    }
  }
  return null
}

/** Hide an AI chat tab from the top tab strip without retiring its backing session or removing it from the sidebar. */
export function hideChatTabView(worktreeId: string, tabId: string): boolean {
  const state = useAppStore.getState()
  const tab = (state.unifiedTabsByWorktree[worktreeId] ?? []).find(
    (candidate) => candidate.id === tabId && candidate.contentType === 'agent-session'
  )
  if (!tab) {
    return false
  }
  const nextHidden = new Set(hiddenIds)
  nextHidden.add(tabId)
  nextHidden.add(chatPaneAddressTabId(tab.entityId))
  commitHiddenIds(nextHidden)

  const groups = state.groupsByWorktree[worktreeId] ?? []
  const group = groups.find((candidate) => candidate.id === tab.groupId)
  if (!group || group.activeTabId !== tabId) {
    return true
  }
  const nextVisibleId = pickNextVisibleTabId(
    group.tabOrder,
    group.recentTabIds ?? [],
    tabId,
    nextHidden
  )
  if (nextVisibleId) {
    state.activateTab(nextVisibleId, { worktreeId, preservePreview: true })
    return true
  }
  useAppStore.setState((current) => ({
    groupsByWorktree: replaceRecordEntries(current.groupsByWorktree, [
      [
        worktreeId,
        (current.groupsByWorktree[worktreeId] ?? []).map((candidate) =>
          candidate.id === group.id ? { ...candidate, activeTabId: null } : candidate
        )
      ]
    ]),
    ...(current.activeWorktreeId === worktreeId &&
    current.activeGroupIdByWorktree[worktreeId] === group.id
      ? { activeTabId: null }
      : {})
  }))
  return true
}

export function resetHiddenChatTabViewsForTests(): void {
  hiddenIds = new Set()
  persistIds(hiddenIds)
  for (const listener of listeners) {
    listener()
  }
}
