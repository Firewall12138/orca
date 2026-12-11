import type { BigTaskItem, OrchestrationBoardState, SubtaskItem } from './orchestration-board-types'
import { normalizeQueueOrders } from './orchestration-slot-scheduler'

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function restoreArchiveSnapshot(
  state: OrchestrationBoardState,
  archiveId: string,
  now = Date.now()
): OrchestrationBoardState {
  const entry = state.archive.find((item) => item.id === archiveId)
  if (!entry) {
    return state
  }
  const remainingArchive = state.archive.filter((item) => item.id !== archiveId)
  if (entry.kind === 'merged_big_task' && entry.snapshot.bigTask) {
    const restoredBt: BigTaskItem = { ...cloneSnapshot(entry.snapshot.bigTask), updatedAt: now }
    const restoredSubs = (entry.snapshot.subtasks ?? []).map((sub) => ({
      ...cloneSnapshot(sub),
      bigTaskId: restoredBt.id,
      updatedAt: now
    }))
    const restoredIds = new Set(restoredSubs.map((sub) => sub.id))
    return {
      ...state,
      bigTasks: [...state.bigTasks, restoredBt],
      subtasks: [...state.subtasks.filter((sub) => !restoredIds.has(sub.id)), ...restoredSubs],
      archive: remainingArchive
    }
  }
  if (entry.snapshot.subtask) {
    const restored = cloneSnapshot(entry.snapshot.subtask)
    const targetBigTaskExists = state.bigTasks.some((bt) => bt.id === restored.bigTaskId)
    const fallbackBt = state.bigTasks.find((bt) => bt.requirementId === restored.requirementId)
    const bigTaskId = targetBigTaskExists
      ? restored.bigTaskId
      : (fallbackBt?.id ?? restored.bigTaskId)
    const nextSubtask: SubtaskItem = {
      ...restored,
      bigTaskId,
      status: restored.status === 'running' ? 'waiting' : restored.status,
      slotId: null,
      updatedAt: now
    }
    return {
      ...state,
      subtasks: normalizeQueueOrders([...state.subtasks, nextSubtask], bigTaskId),
      archive: remainingArchive
    }
  }
  if (entry.snapshot.stagingCard) {
    return {
      ...state,
      stagingCards: [cloneSnapshot(entry.snapshot.stagingCard), ...state.stagingCards],
      archive: remainingArchive
    }
  }
  return { ...state, archive: remainingArchive }
}

/** Batch-accept all recognized suggestions while keeping unrecognized cards stationary in 待分拣. */
export function acceptAllRecognizedStaging(state: OrchestrationBoardState): {
  state: OrchestrationBoardState
  movedCount: number
} {
  let movedCount = 0
  const reqIds = new Set(state.requirements.map((req) => req.id))
  const stagingCards = state.stagingCards.map((card) => {
    if (
      card.requirementId === null &&
      card.suggestion &&
      reqIds.has(card.suggestion.requirementId)
    ) {
      movedCount += 1
      return { ...card, requirementId: card.suggestion.requirementId }
    }
    return card
  })
  return { state: { ...state, stagingCards }, movedCount }
}
