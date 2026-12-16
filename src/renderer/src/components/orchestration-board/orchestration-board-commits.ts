import { toast } from 'sonner'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext } from './orchestration-board-actions'

export function createBoardActionContext(
  getState: BoardActionContext['getState'],
  applyLocalState: BoardActionContext['applyLocalState']
): BoardActionContext {
  const save = async (next: OrchestrationBoardState) => {
    const saved = await window.api.orchestrationBoard.replaceState(next)
    applyLocalState(saved)
    return saved
  }

  // Only replay a pure state transform. A prepared launch may already have side effects.
  const mutate: BoardActionContext['mutate'] = async (updater) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = getState()
      const next = updater(current)
      if (next === current) {
        return current
      }
      try {
        return await save(next)
      } catch (error) {
        if (!String(error).includes('BOARD_REVISION_CONFLICT')) {
          toast.error('看板保存失败，请重试')
          throw error
        }
        applyLocalState(await window.api.orchestrationBoard.getState())
      }
    }
    return commit(updater(getState()))
  }
  const commit = async (next: OrchestrationBoardState) => {
    try {
      return await save(next)
    } catch (error) {
      applyLocalState(await window.api.orchestrationBoard.getState())
      toast.error('看板已变更或保存失败，操作未确认，请核对后重试')
      throw error
    }
  }
  return { getState, applyLocalState, commit, mutate }
}
