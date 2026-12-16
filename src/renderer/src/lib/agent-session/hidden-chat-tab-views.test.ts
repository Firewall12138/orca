// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { chatPaneAddressTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import {
  hideChatTabView,
  isChatTabViewHidden,
  resetHiddenChatTabViewsForTests
} from './hidden-chat-tab-views'

function makeChatTab(id: string, entityId: string, worktreeId: string, groupId: string): Tab {
  return {
    id,
    entityId,
    contentType: 'agent-session',
    agentSessionAgent: 'codex',
    worktreeId,
    groupId,
    executionHostId: 'local',
    label: `Chat ${id}`,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
}

afterEach(() => {
  resetHiddenChatTabViewsForTests()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Plan A: hiding chat tab views without deleting sessions', () => {
  it('hides the active chat tab view on default close command while preserving the backing session, and unhides on activateTab', () => {
    const worktreeId = 'repo::/wt-1'
    const groupId = 'group-1'
    const tabA = makeChatTab('utab-a', 'sess-a', worktreeId, groupId)
    const tabB = makeChatTab('utab-b', 'sess-b', worktreeId, groupId)

    useAppStore.setState({
      activeWorktreeId: worktreeId,
      activeGroupIdByWorktree: { [worktreeId]: groupId },
      groupsByWorktree: {
        [worktreeId]: [
          {
            id: groupId,
            worktreeId,
            activeTabId: tabB.id,
            tabOrder: [tabA.id, tabB.id],
            recentTabIds: [tabA.id, tabB.id]
          }
        ]
      },
      unifiedTabsByWorktree: { [worktreeId]: [tabA, tabB] }
    })

    // Default close (Cmd+W / Tab X) hides tabB view instead of retiring the session.
    expect(
      dispatchWorkspaceTabCommand({
        type: 'close',
        target: { kind: 'tab', worktreeId, tabId: tabB.id }
      })
    ).toBe(true)

    const afterHide = useAppStore.getState()
    expect(isChatTabViewHidden(tabB.id)).toBe(true)
    expect(isChatTabViewHidden(chatPaneAddressTabId('sess-b'))).toBe(true)
    // Backing session tab stays intact in unifiedTabsByWorktree for sidebar & live projection.
    expect(afterHide.unifiedTabsByWorktree[worktreeId]).toHaveLength(2)
    // Active tab switched cleanly to remaining visible tabA.
    expect(afterHide.groupsByWorktree[worktreeId]?.[0]?.activeTabId).toBe(tabA.id)

    // Hiding the last visible tab clears activeTabId without deleting either session.
    expect(hideChatTabView(worktreeId, tabA.id)).toBe(true)
    expect(useAppStore.getState().groupsByWorktree[worktreeId]?.[0]?.activeTabId).toBeNull()
    expect(useAppStore.getState().unifiedTabsByWorktree[worktreeId]).toHaveLength(2)

    // Clicking the sidebar row / activating tabB automatically unhides it.
    useAppStore.getState().activateTab(tabB.id, { worktreeId })
    expect(isChatTabViewHidden(tabB.id)).toBe(false)
    expect(isChatTabViewHidden(chatPaneAddressTabId('sess-b'))).toBe(false)
    expect(useAppStore.getState().groupsByWorktree[worktreeId]?.[0]?.activeTabId).toBe(tabB.id)
  })
})
