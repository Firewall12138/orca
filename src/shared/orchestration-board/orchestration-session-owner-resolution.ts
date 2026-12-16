import type {
  BigTaskItem,
  OrchestrationBoardState,
  SubtaskItem,
  SubtaskStatus
} from './orchestration-board-types'

export function isActiveBoardStatus(status: SubtaskStatus): boolean {
  return status === 'running' || status === 'awaiting_reply' || status === 'blocked'
}

export function latestSessionIdentity(
  sub: SubtaskItem,
  bigTasks: readonly BigTaskItem[]
): { sessionId: string | null; tabId: string | null; runStartedAt: number } {
  const activeRun = sub.runs.find((r) => r.id === sub.activeRunId) ?? sub.runs.at(-1) ?? null
  const bt = bigTasks.find((b) => b.id === sub.bigTaskId)
  const slot = bt?.slots.find((s) => s.id === sub.slotId) ?? null
  return {
    sessionId: activeRun?.sessionId ?? slot?.sessionId ?? null,
    tabId: activeRun?.tabId ?? slot?.tabId ?? null,
    runStartedAt: activeRun?.startedAt ?? sub.updatedAt
  }
}

type OwnerRank = {
  subId: string
  tier: number
  runStartedAt: number
  updatedAt: number
  seq: number
}

function computeOwnerTier(
  sub: SubtaskItem,
  sessionId: string,
  bigTasks: readonly BigTaskItem[]
): number {
  if (sub.status === 'running') {
    const bt = bigTasks.find((b) => b.id === sub.bigTaskId)
    const heldSlot = bt?.slots.find(
      (slot) => slot.busySubtaskId === sub.id && (!slot.sessionId || slot.sessionId === sessionId)
    )
    if (heldSlot) {
      return heldSlot.kind === 'persistent' ? 5 : 4
    }
    return 3
  }
  if (sub.status === 'awaiting_reply' || sub.status === 'blocked') {
    return 2
  }
  if (sub.status === 'reviewing' || sub.status === 'done') {
    return 1
  }
  return 0
}

function isBetterOwner(candidate: OwnerRank, current: OwnerRank): boolean {
  if (candidate.tier !== current.tier) {
    return candidate.tier > current.tier
  }
  if (candidate.runStartedAt !== current.runStartedAt) {
    return candidate.runStartedAt > current.runStartedAt
  }
  if (candidate.updatedAt !== current.updatedAt) {
    return candidate.updatedAt > current.updatedAt
  }
  return candidate.seq > current.seq
}

/**
 * Resolve the single authoritative owner subtask per sessionId so shared hot-slot history
 * never cross-activates older awaiting/settled cards when a newer subtask runs on that session.
 */
export function buildSessionOwnerMap(state: OrchestrationBoardState): Map<string, string> {
  const bestBySession = new Map<string, OwnerRank>()
  for (const sub of state.subtasks) {
    const { sessionId, runStartedAt } = latestSessionIdentity(sub, state.bigTasks)
    if (!sessionId) {
      continue
    }
    const tier = computeOwnerTier(sub, sessionId, state.bigTasks)
    if (tier === 0) {
      continue
    }
    const candidate: OwnerRank = {
      subId: sub.id,
      tier,
      runStartedAt,
      updatedAt: sub.updatedAt,
      seq: sub.seq
    }
    const prev = bestBySession.get(sessionId)
    if (!prev || isBetterOwner(candidate, prev)) {
      bestBySession.set(sessionId, candidate)
    }
  }
  return new Map([...bestBySession.entries()].map(([sid, rank]) => [sid, rank.subId]))
}

/**
 * Enforce the physical invariant: at most one subtask can be `running` on a given `sessionId` at once.
 * Demotes duplicate cross-activated siblings back to `reviewing`/`awaiting_reply` and removes bogus temp slots.
 */
export function healDuplicateRunningSessionOwners(
  state: OrchestrationBoardState,
  now: number
): OrchestrationBoardState {
  const runningBySession = new Map<string, SubtaskItem[]>()
  for (const sub of state.subtasks) {
    if (sub.status !== 'running') {
      continue
    }
    const { sessionId } = latestSessionIdentity(sub, state.bigTasks)
    if (!sessionId) {
      continue
    }
    const list = runningBySession.get(sessionId) ?? []
    list.push(sub)
    runningBySession.set(sessionId, list)
  }
  const demoteIds = new Set<string>()
  const ownerMap = buildSessionOwnerMap(state)
  for (const [sessionId, group] of runningBySession.entries()) {
    if (group.length <= 1) {
      continue
    }
    const winnerId = ownerMap.get(sessionId)
    for (const sub of group) {
      if (sub.id !== winnerId) {
        demoteIds.add(sub.id)
      }
    }
  }
  if (demoteIds.size === 0) {
    return state
  }
  const nextBigTasks = state.bigTasks.map((bt) => ({
    ...bt,
    slots: bt.slots
      .filter(
        (slot) =>
          !(slot.kind === 'temporary' && slot.busySubtaskId && demoteIds.has(slot.busySubtaskId))
      )
      .map((slot) =>
        slot.busySubtaskId && demoteIds.has(slot.busySubtaskId)
          ? { ...slot, busySubtaskId: null, lastUsedAt: now }
          : slot
      ),
    updatedAt: now
  }))
  const nextSubtasks = state.subtasks.map((sub) => {
    if (!demoteIds.has(sub.id)) {
      return sub
    }
    const fallbackStatus: SubtaskStatus = sub.question?.prompt ? 'awaiting_reply' : 'reviewing'
    return {
      ...sub,
      status: fallbackStatus,
      slotId: null,
      runs: sub.runs.map((run) =>
        run.id === sub.activeRunId && run.endedAt === null ? { ...run, endedAt: now } : run
      ),
      updatedAt: now
    }
  })
  return { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }
}
