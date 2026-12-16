import type {
  BigTaskItem,
  OrchestrationBoardState,
  SessionSlot,
  SubtaskRun,
  SubtaskStatus
} from './orchestration-board-types'
import {
  findDirectWaitingChild,
  normalizeQueueOrders,
  spliceSubtaskOutOfChain
} from './orchestration-slot-scheduler'

function makeRunId(now: number, seq: number, runCount: number): string {
  return `run-${now.toString(36)}-${seq}-${runCount}`
}

/** Release any slot held by `subtaskId`: clear persistent `busySubtaskId` or reclaim temporary slot. */
export function releaseSubtaskSlotInBigTasks(
  bigTasks: readonly BigTaskItem[],
  subtaskId: string,
  now: number
): BigTaskItem[] {
  let changed = false
  const next = bigTasks.map((bt) => {
    const holds = bt.slots.some((slot) => slot.busySubtaskId === subtaskId)
    if (!holds) {
      return bt
    }
    changed = true
    const nextSlots = bt.slots
      .filter((slot) => !(slot.kind === 'temporary' && slot.busySubtaskId === subtaskId))
      .map((slot) =>
        slot.busySubtaskId === subtaskId
          ? { ...slot, busySubtaskId: null, sessionId: null, tabId: null, lastUsedAt: now }
          : slot
      )
    return { ...bt, slots: nextSlots, updatedAt: now }
  })
  return changed ? next : [...bigTasks]
}

export type SubtaskTransitionResult = {
  state: OrchestrationBoardState
  needsDispatch: boolean
  needsUrgentFallback: boolean
}

/** Transition a subtask within its BigTask while keeping slot ownership and run boundaries consistent. */
export function transitionSubtaskStatus(
  state: OrchestrationBoardState,
  subtaskId: string,
  targetStatus: SubtaskStatus,
  now = Date.now(),
  extraNote?: string
): SubtaskTransitionResult {
  const sub = state.subtasks.find((item) => item.id === subtaskId)
  if (!sub) {
    return { state, needsDispatch: false, needsUrgentFallback: false }
  }
  const bigTask = state.bigTasks.find((bt) => bt.id === sub.bigTaskId)
  if (!bigTask) {
    return { state, needsDispatch: false, needsUrgentFallback: false }
  }

  if (targetStatus === 'running') {
    if (sub.status === 'running' && sub.slotId) {
      return { state, needsDispatch: false, needsUrgentFallback: false }
    }
    const idleSlot =
      bigTask.slots.find((slot) => slot.busySubtaskId === sub.id) ??
      bigTask.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId) ??
      null
    const tempSlot: SessionSlot | null = !idleSlot
      ? {
          id: `slot-tmp-${now.toString(36)}-${sub.seq}`,
          label: `并行 #${bigTask.slots.filter((s) => s.kind === 'temporary').length + 1}`,
          kind: 'temporary',
          busySubtaskId: sub.id,
          sessionId: null,
          tabId: null,
          engine: sub.engine,
          lastUsedAt: now
        }
      : null
    const chosenSlot = idleSlot ?? tempSlot!
    // Never inherit another subtask's session from an idle concurrency slot; only reuse this subtask's own session.
    const active = sub.runs.find((r) => r.id === sub.activeRunId)
    const ownRun = active?.engine.agent === sub.engine.agent ? active : null
    const retry = sub.status === 'blocked' && active?.instruction
    const latestSessionId = ownRun?.sessionId ?? null
    const latestTabId = ownRun?.tabId ?? null
    const run: SubtaskRun = {
      id: makeRunId(now, sub.seq, sub.runs.length + 1),
      engine: sub.engine,
      triggerKind: retry ? 'retry' : latestSessionId ? 'reopen' : 'initial',
      ...(retry ? { instruction: active.instruction, awaitingDispatch: true } : {}),
      sessionId: latestSessionId,
      tabId: latestTabId,
      startedAt: now,
      endedAt: null,
      summary: latestSessionId
        ? `在 ${chosenSlot.label} 续跑本任务会话`
        : `在 ${chosenSlot.label} 开启独立会话`
    }
    const appendedNotes = [sub.notes, extraNote?.trim()].filter(Boolean).join('\n\n')
    const nextBigTasks = state.bigTasks.map((bt) =>
      bt.id !== bigTask.id
        ? bt
        : {
            ...bt,
            updatedAt: now,
            slots: tempSlot
              ? [...bt.slots, { ...tempSlot, sessionId: latestSessionId, tabId: latestTabId }]
              : bt.slots.map((slot) =>
                  slot.id === chosenSlot.id
                    ? {
                        ...slot,
                        busySubtaskId: sub.id,
                        sessionId: latestSessionId,
                        tabId: latestTabId,
                        lastUsedAt: now
                      }
                    : slot
                )
          }
    )
    const spliced = sub.blockedBySubtaskId
      ? spliceSubtaskOutOfChain(state.subtasks, sub.id, now)
      : state.subtasks
    const nextSubtasks = normalizeQueueOrders(
      spliced.map((item) =>
        item.id !== sub.id
          ? item
          : {
              ...item,
              status: 'running' as SubtaskStatus,
              slotId: chosenSlot.id,
              queueOrder: 0,
              blockedBySubtaskId: null,
              question: null,
              notes: appendedNotes,
              runs: [
                ...item.runs.map((r) =>
                  r.id === item.activeRunId && !r.endedAt ? { ...r, endedAt: now } : r
                ),
                run
              ],
              activeRunId: run.id,
              updatedAt: now
            }
      ),
      bigTask.id
    )
    return {
      state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks },
      needsDispatch: true,
      needsUrgentFallback: false
    }
  }

  const releasesSlot = targetStatus === 'waiting' || targetStatus === 'reviewing'
  const nextBigTasks = releasesSlot
    ? releaseSubtaskSlotInBigTasks(state.bigTasks, sub.id, now)
    : state.bigTasks
  const nextSubtasks = normalizeQueueOrders(
    state.subtasks.map((item) => {
      if (item.id !== sub.id) {
        return item
      }
      const runs = releasesSlot
        ? item.runs.map((r) =>
            r.id === item.activeRunId && !r.endedAt ? { ...r, endedAt: now } : r
          )
        : item.runs
      return {
        ...item,
        status: targetStatus,
        slotId: releasesSlot ? null : item.slotId,
        runs,
        updatedAt: now
      }
    }),
    bigTask.id
  )
  return {
    state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks },
    needsDispatch: false,
    needsUrgentFallback: false
  }
}

/** Move a subtask to another BigTask while releasing any slot held in the source BigTask. */
export function moveSubtaskAcrossBigTasks(
  state: OrchestrationBoardState,
  subtaskId: string,
  targetBigTaskId: string,
  targetStatus: SubtaskStatus,
  now = Date.now()
): SubtaskTransitionResult {
  const sub = state.subtasks.find((item) => item.id === subtaskId)
  const targetBt = state.bigTasks.find((bt) => bt.id === targetBigTaskId)
  if (!sub || !targetBt) {
    return { state, needsDispatch: false, needsUrgentFallback: false }
  }
  const sourceBigTaskId = sub.bigTaskId
  const releasedBigTasks = releaseSubtaskSlotInBigTasks(state.bigTasks, sub.id, now)
  const movedSubtasks = normalizeQueueOrders(
    normalizeQueueOrders(
      state.subtasks.map((item) =>
        item.id !== sub.id
          ? item
          : {
              ...item,
              bigTaskId: targetBt.id,
              requirementId: targetBt.requirementId,
              slotId: null,
              status: targetStatus === 'running' ? 'waiting' : targetStatus,
              runs: item.runs.map((r) =>
                r.id === item.activeRunId && !r.endedAt ? { ...r, endedAt: now } : r
              ),
              updatedAt: now
            }
      ),
      sourceBigTaskId
    ),
    targetBt.id
  )
  const intermediate: OrchestrationBoardState = {
    ...state,
    bigTasks: releasedBigTasks,
    subtasks: movedSubtasks
  }
  if (targetStatus === 'running') {
    return transitionSubtaskStatus(intermediate, sub.id, 'running', now)
  }
  return { state: intermediate, needsDispatch: false, needsUrgentFallback: false }
}

/** Advance the unique direct waiting child in a serial chain once its parent finishes/settles. */
export function promoteChainedChildAfterParent(
  state: OrchestrationBoardState,
  parentSubtaskId: string,
  now = Date.now()
): { state: OrchestrationBoardState; promotedSubtaskId: string | null } {
  if (state.autoAdvanceQueue === false) {
    return { state, promotedSubtaskId: null }
  }
  const child = findDirectWaitingChild(state.subtasks, parentSubtaskId)
  if (!child) {
    return { state, promotedSubtaskId: null }
  }
  // Clear only child's own blockedBySubtaskId while keeping grandchild -> child intact.
  const detached: OrchestrationBoardState = {
    ...state,
    subtasks: state.subtasks.map((item) =>
      item.id === child.id ? { ...item, blockedBySubtaskId: null } : item
    )
  }
  const promoted = transitionSubtaskStatus(detached, child.id, 'running', now)
  return {
    state: promoted.state,
    promotedSubtaskId: promoted.needsDispatch ? child.id : null
  }
}

/** If a persistent slot in `bigTaskId` is now idle and waiting tasks exist, promote the FIFO head. */
export function promoteWaitingHeadIfSlotIdle(
  state: OrchestrationBoardState,
  bigTaskId: string,
  now = Date.now()
): { state: OrchestrationBoardState; promotedSubtaskId: string | null } {
  if (state.autoAdvanceQueue === false) {
    return { state, promotedSubtaskId: null }
  }
  const bt = state.bigTasks.find((item) => item.id === bigTaskId)
  if (!bt) {
    return { state, promotedSubtaskId: null }
  }
  const idleSlot: SessionSlot | null =
    bt.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId) ?? null
  if (!idleSlot) {
    return { state, promotedSubtaskId: null }
  }
  const waitingHead =
    state.subtasks
      .filter(
        (item) =>
          item.bigTaskId === bigTaskId && item.status === 'waiting' && !item.blockedBySubtaskId
      )
      .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)[0] ?? null
  if (!waitingHead) {
    return { state, promotedSubtaskId: null }
  }
  const promoted = transitionSubtaskStatus(state, waitingHead.id, 'running', now)
  return {
    state: promoted.state,
    promotedSubtaskId: promoted.needsDispatch ? waitingHead.id : null
  }
}
