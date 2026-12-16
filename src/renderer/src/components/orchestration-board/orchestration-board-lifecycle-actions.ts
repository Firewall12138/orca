import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { restoreArchiveSnapshot } from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext } from './orchestration-board-actions'

function refreshOrcaWorktrees(repoId?: string | null): void {
  const store = useAppStore.getState()
  void (repoId ? store.fetchWorktrees(repoId) : store.fetchAllWorktrees())
}

export async function restoreArchiveWithReopenAction(
  ctx: BoardActionContext,
  applyState: (next: OrchestrationBoardState) => void,
  archiveId: string
): Promise<void> {
  const entry = ctx.getState().archive.find((item) => item.id === archiveId)
  if (entry?.kind === 'archived_requirement') {
    const res = await window.api.orchestrationBoard.reopenArchivedRequirement(archiveId)
    if (!res.ok) {
      toast.error(res.message || '重开工作区失败')
      return
    }
    if (res.state) {
      applyState(res.state)
    }
    refreshOrcaWorktrees(res.repoIdToRefresh)
    toast.success(res.message)
    return
  }
  await ctx.mutate((prev) => restoreArchiveSnapshot(prev, archiveId))
  toast.success('已从快照无损还原')
}

export async function archiveOrDeleteRequirementAction(
  applyState: (next: OrchestrationBoardState) => void,
  input: {
    requirementId: string
    mode: 'hide_only' | 'archive_teardown' | 'delete_teardown'
    summary?: string
    closeMemory?: boolean
    deleteLocalBranch?: boolean
  }
): Promise<boolean> {
  const res = await window.api.orchestrationBoard.archiveOrDeleteRequirement(input)
  if (!res.ok) {
    toast.error(res.message || '操作工作区失败')
    return false
  }
  if (res.state) {
    applyState(res.state)
  }
  refreshOrcaWorktrees(res.repoIdToRefresh)
  toast.success(res.message)
  return true
}

export async function mergeRequirementsWorkspaceAction(
  applyState: (next: OrchestrationBoardState) => void,
  input: {
    sourceRequirementId: string
    targetRequirementId: string
    teardownSource?: boolean
  }
): Promise<boolean> {
  const res = await window.api.orchestrationBoard.mergeRequirementsWorkspace(input)
  if (!res.ok) {
    toast.error(res.message || '合并工作区失败')
    return false
  }
  if (res.state) {
    applyState(res.state)
  }
  refreshOrcaWorktrees(res.repoIdToRefresh)
  toast.success(res.message)
  return true
}
