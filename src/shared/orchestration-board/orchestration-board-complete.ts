import type {
  OrchestrationBoardState,
  SessionSlot,
  SubtaskItem,
  SubtaskRun,
  SubtaskStatus
} from './orchestration-board-types'
import { findDirectWaitingChild } from './orchestration-subtask-chain'

function makeId(prefix: string, now: number, suffix: string | number): string {
  return `${prefix}-${now.toString(36)}-${suffix}`
}

function findOwnSessionRun(sub: SubtaskItem | null): SubtaskRun | null {
  if (!sub) {
    return null
  }
  return (
    sub.runs.find((r) => r.id === sub.activeRunId && r.sessionId) ??
    sub.runs.toReversed().find((r) => r.sessionId) ??
    null
  )
}

/** Complete subtask: reclaim temporary slot, then advance its direct chained child (or legacy waiting head). */
export function completeSubtaskAndPromoteNext(
  state: OrchestrationBoardState,
  subtaskId: string,
  summary: string | undefined,
  now: number,
  normalizeQueueOrders: (subtasks: readonly SubtaskItem[], bigTaskId: string) => SubtaskItem[]
): { state: OrchestrationBoardState; promotedSubtaskId: string | null } {
  const subtask = state.subtasks.find((item) => item.id === subtaskId)
  if (!subtask) {
    return { state, promotedSubtaskId: null }
  }
  const bigTask = state.bigTasks.find((item) => item.id === subtask.bigTaskId)
  if (!bigTask) {
    return { state, promotedSubtaskId: null }
  }
  const occupiedSlot = bigTask.slots.find((slot) => slot.id === subtask.slotId) ?? null
  const chainedChild = findDirectWaitingChild(state.subtasks, subtask.id)
  const idlePersistent =
    occupiedSlot?.kind === 'persistent'
      ? occupiedSlot
      : (bigTask.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId) ?? null)
  const waitingHead =
    chainedChild ??
    (idlePersistent
      ? (state.subtasks
          .filter(
            (item) =>
              item.bigTaskId === bigTask.id && item.status === 'waiting' && !item.blockedBySubtaskId
          )
          .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)[0] ?? null)
      : null)
  const extraTempSlot: SessionSlot | null =
    waitingHead && !idlePersistent
      ? {
          id: `slot-tmp-${now.toString(36)}-${waitingHead.seq}`,
          label: `接力 #${waitingHead.seq}`,
          kind: 'temporary',
          busySubtaskId: waitingHead.id,
          sessionId: null,
          tabId: null,
          engine: waitingHead.engine,
          lastUsedAt: now
        }
      : null
  const promotionSlot = idlePersistent ?? extraTempSlot

  const waitingOwnRun = findOwnSessionRun(waitingHead)
  const waitingOwnSessionId = waitingOwnRun?.sessionId ?? null
  const waitingOwnTabId = waitingOwnRun?.tabId ?? null
  const promotedRun: SubtaskRun | null =
    waitingHead && promotionSlot
      ? {
          id: makeId('run', now, waitingHead.runs.length + 1),
          engine: waitingHead.engine,
          triggerKind: waitingOwnSessionId ? 'reopen' : 'initial',
          sessionId: waitingOwnSessionId,
          tabId: waitingOwnTabId,
          startedAt: now,
          endedAt: null,
          summary: waitingOwnSessionId
            ? `在 ${promotionSlot.label} 续跑本任务会话`
            : `在 ${promotionSlot.label} 开启独立会话`
        }
      : null

  const factLine =
    summary?.trim() ||
    (occupiedSlot?.kind === 'temporary'
      ? `已完成 #${subtask.seq} ${subtask.title}（已回收 ${occupiedSlot.label}）`
      : '')

  const nextBigTasks = state.bigTasks.map((bt) => {
    if (bt.id !== bigTask.id) {
      return bt
    }
    const keptSlots =
      occupiedSlot?.kind === 'temporary'
        ? bt.slots.filter((s) => s.id !== occupiedSlot.id)
        : bt.slots
    const mappedSlots = keptSlots.map((slot) =>
      promotionSlot && slot.id === promotionSlot.id
        ? {
            ...slot,
            busySubtaskId: waitingHead?.id ?? null,
            sessionId: waitingHead ? waitingOwnSessionId : null,
            tabId: waitingHead ? waitingOwnTabId : null,
            lastUsedAt: now
          }
        : occupiedSlot && slot.id === occupiedSlot.id
          ? { ...slot, busySubtaskId: null, sessionId: null, tabId: null }
          : slot
    )
    const pinnedFacts =
      factLine && !bt.pinnedFacts.includes(factLine)
        ? [...bt.pinnedFacts, factLine]
        : bt.pinnedFacts
    return {
      ...bt,
      slots: extraTempSlot ? [...mappedSlots, extraTempSlot] : mappedSlots,
      pinnedFacts,
      updatedAt: now
    }
  })

  const nextSubtasks = normalizeQueueOrders(
    state.subtasks.map((item) => {
      if (item.id === subtask.id) {
        return {
          ...item,
          status: 'done' as SubtaskStatus,
          slotId: null,
          queueOrder: 0,
          blockedBySubtaskId: null,
          updatedAt: now,
          runs: item.runs.map((run) =>
            run.id === item.activeRunId && !run.endedAt ? { ...run, endedAt: now } : run
          )
        }
      }
      if (waitingHead && item.id === waitingHead.id && promotionSlot && promotedRun) {
        return {
          ...item,
          status: 'running' as SubtaskStatus,
          slotId: promotionSlot.id,
          queueOrder: 0,
          blockedBySubtaskId: null,
          runs: [...item.runs, promotedRun],
          activeRunId: promotedRun.id,
          updatedAt: now
        }
      }
      return item
    }),
    bigTask.id
  )
  return {
    state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks },
    promotedSubtaskId: waitingHead?.id ?? null
  }
}
