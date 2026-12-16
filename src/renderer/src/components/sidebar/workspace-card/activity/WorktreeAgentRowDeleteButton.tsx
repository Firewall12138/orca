import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { DashboardAgentRow as DashboardAgentRowData } from '@/components/dashboard/rows/dashboard-agent-row'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { getStructuredAgentSessionTabsByPaneKey } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { useAppStore } from '@/store/index'
import { chatPaneAddressTabId } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'

export function resolveSidebarAgentUnifiedTabId(agent: DashboardAgentRowData): string | null {
  const state = useAppStore.getState()
  const nativeTab = getStructuredAgentSessionTabsByPaneKey(state.unifiedTabsByWorktree).get(
    agent.paneKey
  )
  if (
    nativeTab &&
    nativeTab.worktreeId === agent.tab.worktreeId &&
    (nativeTab.id === agent.tab.id || chatPaneAddressTabId(nativeTab.entityId) === agent.tab.id)
  ) {
    return isBotChatTab(nativeTab, state) ? null : nativeTab.id
  }
  const worktreeTabs = state.unifiedTabsByWorktree[agent.tab.worktreeId] ?? []
  const matched = worktreeTabs.find(
    (tab) => tab.id === agent.tab.id || tab.entityId === agent.tab.id
  )
  if (!matched || isBotChatTab(matched, state)) {
    return null
  }
  return matched.id
}

type WorktreeAgentRowDeleteButtonProps = {
  agent: DashboardAgentRowData
  disabled?: boolean
}

export function WorktreeAgentRowDeleteButton({
  agent,
  disabled = false
}: WorktreeAgentRowDeleteButtonProps): React.JSX.Element | null {
  if (disabled || agent.rowSource === 'subagent' || agent.childRow) {
    return null
  }
  const handleDelete = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const tabId = resolveSidebarAgentUnifiedTabId(agent)
    if (!tabId) {
      return
    }
    const ok = dispatchWorkspaceTabCommand({
      type: 'close',
      target: { kind: 'tab', worktreeId: agent.tab.worktreeId, tabId },
      retireSession: true
    })
    if (ok && agent.state !== 'working') {
      toast.success('已关闭对话并移入左侧回收站')
    }
  }

  return (
    <button
      type="button"
      aria-label="关闭对话并移入回收站"
      title="关闭对话并移入回收站"
      onClick={handleDelete}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className="hidden size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground/75 transition-colors hover:bg-destructive/15 hover:text-destructive group-hover/compact-agent-row:inline-flex"
    >
      <Trash2 className="size-3" />
    </button>
  )
}
