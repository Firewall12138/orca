import type {
  BigTaskItem,
  OrchestrationBoardState,
  SessionSlot,
  SubtaskItem,
  SubtaskStatus
} from './orchestration-board-types'
import { buildRoutingProfile } from './orchestration-routing-profile'
import { boardPreview } from './orchestration-instructions'
import { releaseSlotForAttention } from './orchestration-turn-outcome'
import { normalizeQueueOrders } from './orchestration-slot-scheduler'
import {
  buildSessionOwnerMap,
  healDuplicateRunningSessionOwners,
  isActiveBoardStatus,
  latestSessionIdentity
} from './orchestration-session-owner-resolution'

export {
  buildSessionOwnerMap,
  healDuplicateRunningSessionOwners,
  isActiveBoardStatus,
  latestSessionIdentity
}

export function reactivateSubtaskFromLiveSession(
  state: OrchestrationBoardState,
  sub: SubtaskItem,
  sessionId: string | null,
  liveTabId: string,
  targetStatus: SubtaskStatus,
  question: SubtaskItem['question'],
  now: number
): { state: OrchestrationBoardState; newRunId: string } {
  const bt = state.bigTasks.find((item) => item.id === sub.bigTaskId)
  const matchingIdlePersistent =
    bt?.slots.find(
      (slot) => slot.kind === 'persistent' && slot.sessionId === sessionId && !slot.busySubtaskId
    ) ?? null
  const existingTemp =
    bt?.slots.find((slot) => slot.kind === 'temporary' && slot.sessionId === sessionId) ?? null

  let boundSlotId: string | null = matchingIdlePersistent?.id ?? existingTemp?.id ?? null
  let createdTempSlot: SessionSlot | null = null
  if (!boundSlotId && bt) {
    const tempIdx = bt.slots.filter((s) => s.kind === 'temporary').length + 1
    createdTempSlot = {
      id: `slot-tmp-${now.toString(36)}-${tempIdx}`,
      label: `续聊 #${tempIdx}`,
      kind: 'temporary',
      busySubtaskId: sub.id,
      sessionId,
      tabId: liveTabId,
      engine: sub.engine,
      lastUsedAt: now
    }
    boundSlotId = createdTempSlot.id
  }

  const newRunId = `run-${now.toString(36)}-${sub.seq}-${sub.runs.length + 1}`
  const nextBigTasks = state.bigTasks.map((item) => {
    if (item.id !== sub.bigTaskId) {
      return item
    }
    if (createdTempSlot) {
      return { ...item, slots: [...item.slots, createdTempSlot], updatedAt: now }
    }
    return {
      ...item,
      updatedAt: now,
      slots: item.slots.map((slot) =>
        slot.id === boundSlotId
          ? { ...slot, busySubtaskId: sub.id, tabId: liveTabId, lastUsedAt: now }
          : slot
      )
    }
  })
  const nextSubtasks = state.subtasks.map((item) =>
    item.id !== sub.id
      ? item
      : {
          ...item,
          status: targetStatus,
          slotId: boundSlotId,
          queueOrder: 0,
          question,
          runs: [
            ...item.runs,
            {
              id: newRunId,
              engine: item.engine,
              triggerKind: 'reopen' as const,
              sessionId,
              tabId: liveTabId,
              startedAt: now,
              endedAt: null,
              summary: '原会话追问继续执行'
            }
          ],
          activeRunId: newRunId,
          updatedAt: now
        }
  )
  return { state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }, newRunId }
}

export function healOrphanedBusySlots(
  state: OrchestrationBoardState,
  now: number
): OrchestrationBoardState {
  const activeIds = new Set(
    state.subtasks.filter((sub) => isActiveBoardStatus(sub.status)).map((sub) => sub.id)
  )
  let changed = false
  const nextBigTasks = state.bigTasks.map((bt) => {
    const hasOrphan = bt.slots.some(
      (slot) => slot.busySubtaskId !== null && !activeIds.has(slot.busySubtaskId)
    )
    if (!hasOrphan) {
      return bt
    }
    changed = true
    const nextSlots = bt.slots
      .filter(
        (slot) =>
          !(
            slot.kind === 'temporary' &&
            (!slot.busySubtaskId || !activeIds.has(slot.busySubtaskId))
          )
      )
      .map((slot) =>
        slot.busySubtaskId && !activeIds.has(slot.busySubtaskId)
          ? { ...slot, busySubtaskId: null, lastUsedAt: now }
          : slot
      )
    return { ...bt, slots: nextSlots, updatedAt: now }
  })
  return changed ? { ...state, bigTasks: nextBigTasks } : state
}

/**
 * Heal ghost `running` subtasks that have neither a bound live session/tab nor an active busy slot.
 * Demotes them back to `waiting` at the head of their BigTask queue without launching unsolicited runs.
 */
export function healGhostRunningSubtasks(
  state: OrchestrationBoardState,
  now: number,
  graceMs = 20_000
): OrchestrationBoardState {
  const ghostIds = new Set<string>()
  const affectedBigTaskIds = new Set<string>()
  let healed = state

  for (const sub of state.subtasks) {
    if (sub.status !== 'running') {
      continue
    }
    const bt = state.bigTasks.find((item) => item.id === sub.bigTaskId)
    const boundSlot = sub.slotId ? (bt?.slots.find((s) => s.id === sub.slotId) ?? null) : null
    const activeRun = sub.runs.find((r) => r.id === sub.activeRunId) ?? sub.runs.at(-1) ?? null
    const hasSessionIdentity = Boolean(
      activeRun?.sessionId || activeRun?.tabId || boundSlot?.sessionId || boundSlot?.tabId
    )
    if (hasSessionIdentity && !activeRun?.awaitingDispatch) {
      continue
    }
    const neverLaunched = sub.runs.length === 0
    if (neverLaunched) {
      ghostIds.add(sub.id)
      affectedBigTaskIds.add(sub.bigTaskId)
    } else if (now - (activeRun?.startedAt ?? sub.updatedAt) >= graceMs) {
      healed = releaseSlotForAttention(
        healed,
        sub,
        boundSlot,
        null,
        'blocked',
        '未确认会话启动或指令送达，已暂停接力。请先核对原会话再重试。',
        now
      )
    }
  }

  if (ghostIds.size === 0) {
    return healed
  }

  let nextSubtasks = healed.subtasks.map((sub) =>
    !ghostIds.has(sub.id)
      ? sub
      : {
          ...sub,
          status: 'waiting' as SubtaskStatus,
          slotId: null,
          queueOrder: 0,
          updatedAt: now
        }
  )
  for (const bigTaskId of affectedBigTaskIds) {
    nextSubtasks = normalizeQueueOrders(nextSubtasks, bigTaskId)
  }

  const nextBigTasks = healed.bigTasks.map((bt) => {
    if (!affectedBigTaskIds.has(bt.id)) {
      return bt
    }
    return {
      ...bt,
      updatedAt: now,
      slots: bt.slots.map((slot) =>
        slot.busySubtaskId && ghostIds.has(slot.busySubtaskId)
          ? { ...slot, busySubtaskId: null, lastUsedAt: now }
          : slot
      )
    }
  })

  return { ...healed, bigTasks: nextBigTasks, subtasks: nextSubtasks }
}

export function releaseSlotForReview(
  state: OrchestrationBoardState,
  subtask: SubtaskItem,
  slot: SessionSlot | null,
  liveTabId: string | null,
  now: number,
  reply?: string
): OrchestrationBoardState {
  const nextBigTasks: BigTaskItem[] = state.bigTasks.map((bt) => {
    if (bt.id !== subtask.bigTaskId) {
      return bt
    }
    const nextSlots =
      slot?.kind === 'temporary'
        ? bt.slots.filter((s) => s.id !== slot.id)
        : bt.slots.map((s) =>
            slot && s.id === slot.id
              ? {
                  ...s,
                  busySubtaskId: null,
                  sessionId: null,
                  tabId: null,
                  lastUsedAt: now
                }
              : s
          )
    return { ...bt, slots: nextSlots, updatedAt: now }
  })
  const nextSubtasks = state.subtasks.map((item) =>
    item.id !== subtask.id
      ? item
      : {
          ...item,
          status: (item.ephemeral && !item.pendingInstructions?.length
            ? 'done'
            : 'reviewing') as SubtaskStatus,
          slotId: null,
          question: null,
          routingProfile: buildRoutingProfile({
            title: item.title,
            notes: item.notes,
            diffStat: item.diffStat,
            existing: item.routingProfile,
            intentKind: item.ephemeral ? 'ephemeral' : undefined,
            now
          }),
          updatedAt: now,
          runs: item.runs.map((run) =>
            run.id === item.activeRunId
              ? {
                  ...run,
                  tabId: liveTabId ?? run.tabId,
                  endedAt: run.endedAt ?? now,
                  ...(reply?.trim() ? { resultPreview: boardPreview(reply) } : {})
                }
              : run
          )
        }
  )
  return { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }
}
