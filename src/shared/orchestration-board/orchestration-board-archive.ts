import type {
  ArchiveSnapshotEntry,
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  RequirementArchiveSnapshot,
  RichAttachment,
  SessionSlot,
  SubtaskItem,
  SubtaskRun,
  SubtaskStatus
} from './orchestration-board-types'
import { normalizeQueueOrders, spliceSubtaskOutOfChain } from './orchestration-slot-scheduler'
export {
  healLegacyMergedBigTasks,
  mergeRequirementCardsInState
} from './orchestration-board-requirement-merge'

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function archiveRequirementInState(
  state: OrchestrationBoardState,
  input: {
    requirementId: string
    reason: string
    workspaceMeta: Omit<
      RequirementArchiveSnapshot,
      'requirement' | 'bigTasks' | 'subtasks' | 'externalWaits'
    >
    hideWorktreeId?: boolean
    keepArchiveEntry?: boolean
    now?: number
  }
): OrchestrationBoardState {
  const req = state.requirements.find((item) => item.id === input.requirementId)
  if (!req) {
    return state
  }
  const now = input.now ?? Date.now()
  const reqBigTasks = state.bigTasks.filter((bt) => bt.requirementId === req.id)
  const reqSubtasks = state.subtasks.filter((sub) => sub.requirementId === req.id)
  const reqWaits = state.externalWaits.filter((wait) => wait.requirementId === req.id)
  const remainingRequirements = state.requirements.filter((item) => item.id !== req.id)
  const hiddenSet = new Set(state.hiddenWorktreeIds ?? [])
  if (input.hideWorktreeId !== false && req.worktreeId) {
    hiddenSet.add(req.worktreeId)
  }
  const archiveEntry: ArchiveSnapshotEntry = {
    id: `arc-req-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    kind: 'archived_requirement',
    title: req.name,
    reason: input.reason,
    targetId: null,
    targetLabel: input.workspaceMeta.worktreePath || req.branch || null,
    archivedAt: now,
    snapshot: {
      requirementArchive: {
        requirement: cloneSnapshot(req),
        bigTasks: cloneSnapshot(reqBigTasks),
        subtasks: cloneSnapshot(reqSubtasks),
        externalWaits: cloneSnapshot(reqWaits),
        ...input.workspaceMeta
      }
    }
  }
  const activeRequirementId =
    state.activeRequirementId === req.id
      ? (remainingRequirements[0]?.id ?? null)
      : state.activeRequirementId
  return {
    ...state,
    activeRequirementId,
    requirements: remainingRequirements,
    bigTasks: state.bigTasks.filter((bt) => bt.requirementId !== req.id),
    subtasks: state.subtasks.filter((sub) => sub.requirementId !== req.id),
    externalWaits: state.externalWaits.filter((wait) => wait.requirementId !== req.id),
    stagingCards: state.stagingCards.map((card) =>
      card.requirementId === req.id ? { ...card, requirementId: null } : card
    ),
    hiddenWorktreeIds: [...hiddenSet],
    archive: input.keepArchiveEntry === false ? state.archive : [archiveEntry, ...state.archive]
  }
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
  if (entry.kind === 'archived_requirement' && entry.snapshot.requirementArchive) {
    const snap = entry.snapshot.requirementArchive
    const restoredReq = { ...cloneSnapshot(snap.requirement), lastActiveAt: now }
    const restoredBts = cloneSnapshot(snap.bigTasks).map((bt) => ({ ...bt, updatedAt: now }))
    const restoredSubs = cloneSnapshot(snap.subtasks).map((sub) => ({
      ...sub,
      status: sub.status === 'running' ? ('waiting' as const) : sub.status,
      slotId: null,
      updatedAt: now
    }))
    const restoredWaits = cloneSnapshot(snap.externalWaits ?? [])
    const reqIds = new Set([restoredReq.id])
    const btIds = new Set(restoredBts.map((bt) => bt.id))
    const subIds = new Set(restoredSubs.map((sub) => sub.id))
    const waitIds = new Set(restoredWaits.map((w) => w.id))
    const hiddenWorktreeIds = (state.hiddenWorktreeIds ?? []).filter(
      (id) => id !== restoredReq.worktreeId
    )
    return {
      ...state,
      activeRequirementId: restoredReq.id,
      requirements: [...state.requirements.filter((r) => !reqIds.has(r.id)), restoredReq],
      bigTasks: [...state.bigTasks.filter((b) => !btIds.has(b.id)), ...restoredBts],
      subtasks: [...state.subtasks.filter((s) => !subIds.has(s.id)), ...restoredSubs],
      externalWaits: [...state.externalWaits.filter((w) => !waitIds.has(w.id)), ...restoredWaits],
      hiddenWorktreeIds,
      archive: remainingArchive
    }
  }
  if (entry.kind === 'merged_big_task' && entry.snapshot.bigTask) {
    const restoredBt: BigTaskItem = { ...cloneSnapshot(entry.snapshot.bigTask), updatedAt: now }
    const originalIds = new Set(entry.snapshot.subtasks?.map((sub) => sub.id))
    const restoredSubs = state.subtasks
      .filter((sub) => originalIds.has(sub.id) && sub.bigTaskId === entry.targetId)
      .map((sub) => ({
        ...sub,
        bigTaskId: restoredBt.id,
        updatedAt: now
      }))
    const restoredIds = new Set(restoredSubs.map((sub) => sub.id))
    const occupied =
      state.bigTasks
        .find((bt) => bt.id === entry.targetId)
        ?.slots.filter((slot) => slot.busySubtaskId && restoredIds.has(slot.busySubtaskId)) ?? []
    restoredBt.slots = [
      ...restoredBt.slots
        .filter((s) => s.kind === 'persistent' && !occupied.some((live) => live.id === s.id))
        .map((s) => ({ ...s, busySubtaskId: null, tabId: null, sessionId: null })),
      ...occupied
    ]
    return {
      ...state,
      bigTasks: [
        ...state.bigTasks.map((bt) =>
          bt.id === entry.targetId
            ? {
                ...bt,
                slots: bt.slots.filter((slot) => !occupied.includes(slot))
              }
            : bt
        ),
        restoredBt
      ],
      subtasks: [...state.subtasks.filter((sub) => !restoredIds.has(sub.id)), ...restoredSubs],
      archive: remainingArchive
    }
  }
  if (entry.snapshot.subtask) {
    const restored = cloneSnapshot(entry.snapshot.subtask)
    if (entry.kind === 'merged_subtask') {
      const alreadyOwned = new Set(
        state.subtasks.flatMap((sub) => [
          ...(sub.pendingInstructions ?? []).map((item) => item.id),
          ...sub.runs.map((run) => run.instruction?.id)
        ])
      )
      restored.pendingInstructions = restored.pendingInstructions?.filter(
        (item) => !alreadyOwned.has(item.id)
      )
    }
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
    const parent = state.subtasks.find((s) => s.id === nextSubtask.blockedBySubtaskId)
    if (!parent || parent.status === 'done' || parent.bigTaskId !== bigTaskId) {
      nextSubtask.blockedBySubtaskId = null
    }
    const remaining = !nextSubtask.blockedBySubtaskId
      ? state.subtasks
      : state.subtasks.map((sub) =>
          sub.status === 'waiting' && sub.blockedBySubtaskId === nextSubtask.blockedBySubtaskId
            ? { ...sub, blockedBySubtaskId: nextSubtask.id, updatedAt: now }
            : sub
        )
    return {
      ...state,
      subtasks: normalizeQueueOrders([...remaining, nextSubtask], bigTaskId),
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

export function triggerUrgentParallelSlot(
  state: OrchestrationBoardState,
  input: {
    subtaskId: string
    engine?: EngineSelection
    note?: string
    attachments?: RichAttachment[]
    now?: number
  }
): { state: OrchestrationBoardState; tempSlot: SessionSlot } {
  const now = input.now ?? Date.now()
  const subtask = state.subtasks.find((item) => item.id === input.subtaskId)
  if (!subtask) {
    throw new Error(`Subtask not found: ${input.subtaskId}`)
  }
  const bigTask = state.bigTasks.find((item) => item.id === subtask.bigTaskId)
  if (!bigTask) {
    throw new Error(`BigTask not found: ${subtask.bigTaskId}`)
  }
  const tempIndex = bigTask.slots.filter((slot) => slot.kind === 'temporary').length + 1
  const engine = input.engine ?? subtask.engine
  const tempSlot: SessionSlot = {
    id: `slot-tmp-${now.toString(36)}-${tempIndex}`,
    label: `临时 #${tempIndex}`,
    kind: 'temporary',
    busySubtaskId: subtask.id,
    sessionId: null,
    tabId: null,
    engine,
    lastUsedAt: now
  }
  const run: SubtaskRun = {
    id: `run-${now.toString(36)}-${subtask.runs.length + 1}`,
    engine,
    triggerKind: 'urgent_fork',
    sessionId: null,
    tabId: null,
    startedAt: now,
    endedAt: null,
    summary: `加急临时并发 (${tempSlot.label})`
  }
  const appendedNotes = [subtask.notes, input.note?.trim()].filter(Boolean).join('\n\n')
  const nextBigTasks = state.bigTasks.map((bt) =>
    bt.id !== bigTask.id ? bt : { ...bt, updatedAt: now, slots: [...bt.slots, tempSlot] }
  )
  // Splice out of any serial chain so A -> B -> C heals cleanly to A -> C when B runs urgently in parallel.
  const spliced = spliceSubtaskOutOfChain(state.subtasks, subtask.id, now)
  const nextSubtasks = normalizeQueueOrders(
    spliced.map((item) =>
      item.id !== subtask.id
        ? item
        : {
            ...item,
            status: 'running' as SubtaskStatus,
            engine,
            slotId: tempSlot.id,
            queueOrder: 0,
            blockedBySubtaskId: null,
            notes: appendedNotes,
            attachments: [...item.attachments, ...(input.attachments ?? [])],
            runs: [...item.runs, run],
            activeRunId: run.id,
            updatedAt: now
          }
    ),
    bigTask.id
  )
  return { state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }, tempSlot }
}
