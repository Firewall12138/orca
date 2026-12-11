import type {
  EngineSelection,
  OrchestrationBoardState,
  RichAttachment,
  SessionSlot,
  SubtaskItem,
  SubtaskRun,
  SubtaskStatus
} from './orchestration-board-types'

function makeId(prefix: string, now: number, suffix: string | number): string {
  return `${prefix}-${now.toString(36)}-${suffix}`
}

export function normalizeQueueOrders(
  subtasks: readonly SubtaskItem[],
  bigTaskId: string
): SubtaskItem[] {
  const waitingIds = subtasks
    .filter((item) => item.bigTaskId === bigTaskId && item.status === 'waiting')
    .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)
    .map((item) => item.id)
  const orderById = new Map(waitingIds.map((id, idx) => [id, idx + 1]))
  return subtasks.map((item) =>
    item.bigTaskId !== bigTaskId ? item : { ...item, queueOrder: orderById.get(item.id) ?? 0 }
  )
}

/** Intake into a BigTask: auto-reuse idle hot slot for KV cache hit, else queue in waiting. */
export function enqueueSubtaskInBigTask(
  state: OrchestrationBoardState,
  input: {
    bigTaskId: string
    title: string
    notes?: string
    engine?: EngineSelection
    attachments?: RichAttachment[]
    feishuOrigin?: SubtaskItem['feishuOrigin']
    now?: number
  }
): { state: OrchestrationBoardState; subtask: SubtaskItem; reusedSlot: SessionSlot | null } {
  const now = input.now ?? Date.now()
  const bigTask = state.bigTasks.find((item) => item.id === input.bigTaskId)
  if (!bigTask) {
    throw new Error(`BigTask not found: ${input.bigTaskId}`)
  }
  const seq = state.nextSeq
  const subtaskId = makeId('st', now, seq)
  const engine = input.engine ?? bigTask.defaultEngine
  const idleSlot = bigTask.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId)

  const initialRun: SubtaskRun | null = idleSlot
    ? {
        id: makeId('run', now, seq),
        engine,
        triggerKind: idleSlot.sessionId ? 'reopen' : 'initial',
        sessionId: idleSlot.sessionId,
        tabId: idleSlot.tabId,
        startedAt: now,
        endedAt: null,
        summary: idleSlot.sessionId ? `复用热槽位 ${idleSlot.label}` : `在 ${idleSlot.label} 启动`
      }
    : null

  const existingWaiting = state.subtasks.filter(
    (item) => item.bigTaskId === bigTask.id && item.status === 'waiting'
  ).length

  const subtask: SubtaskItem = {
    id: subtaskId,
    seq,
    requirementId: bigTask.requirementId,
    bigTaskId: bigTask.id,
    title: input.title.trim() || `任务 #${seq}`,
    status: idleSlot ? 'running' : 'waiting',
    engine,
    slotId: idleSlot ? idleSlot.id : null,
    queueOrder: idleSlot ? 0 : existingWaiting + 1,
    runs: initialRun ? [initialRun] : [],
    activeRunId: initialRun?.id ?? null,
    externalWaitId: null,
    diffStat: null,
    question: null,
    replyDraft: null,
    feishuOrigin: input.feishuOrigin ?? null,
    attachments: input.attachments ? [...input.attachments] : [],
    notes: input.notes?.trim() ?? '',
    createdAt: now,
    updatedAt: now
  }

  const updatedBigTasks = state.bigTasks.map((bt) =>
    bt.id !== bigTask.id
      ? bt
      : {
          ...bt,
          updatedAt: now,
          slots: bt.slots.map((slot) =>
            idleSlot && slot.id === idleSlot.id
              ? { ...slot, busySubtaskId: subtask.id, engine, lastUsedAt: now }
              : slot
          )
        }
  )

  const nextState: OrchestrationBoardState = {
    ...state,
    nextSeq: seq + 1,
    bigTasks: updatedBigTasks,
    subtasks: normalizeQueueOrders([...state.subtasks, subtask], bigTask.id)
  }
  return { state: nextState, subtask, reusedSlot: idleSlot ?? null }
}

/** Urgent parallel override: spawn a temporary parallel slot that auto-reclaims upon completion. */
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
    id: makeId('slot-tmp', now, tempIndex),
    label: `临时 #${tempIndex}`,
    kind: 'temporary',
    busySubtaskId: subtask.id,
    sessionId: null,
    tabId: null,
    engine,
    lastUsedAt: now
  }
  const run: SubtaskRun = {
    id: makeId('run', now, subtask.runs.length + 1),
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
  const nextSubtasks = normalizeQueueOrders(
    state.subtasks.map((item) =>
      item.id !== subtask.id
        ? item
        : {
            ...item,
            status: 'running' as SubtaskStatus,
            engine,
            slotId: tempSlot.id,
            queueOrder: 0,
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

/** Complete subtask: reclaim temporary slot into BigTask memory, or reuse persistent slot for FIFO waiting head. */
export function completeSubtaskAndPromoteNext(
  state: OrchestrationBoardState,
  subtaskId: string,
  summary?: string,
  now = Date.now()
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
  const waitingHead =
    occupiedSlot?.kind === 'persistent'
      ? (state.subtasks
          .filter((item) => item.bigTaskId === bigTask.id && item.status === 'waiting')
          .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)[0] ?? null)
      : null

  const promotedRun: SubtaskRun | null =
    waitingHead && occupiedSlot
      ? {
          id: makeId('run', now, waitingHead.runs.length + 1),
          engine: waitingHead.engine,
          triggerKind: occupiedSlot.sessionId ? 'reopen' : 'initial',
          sessionId: occupiedSlot.sessionId,
          tabId: occupiedSlot.tabId,
          startedAt: now,
          endedAt: null,
          summary: `自动接棒复用 ${occupiedSlot.label}`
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
    const nextSlots =
      occupiedSlot?.kind === 'temporary'
        ? bt.slots.filter((slot) => slot.id !== occupiedSlot.id)
        : bt.slots.map((slot) =>
            occupiedSlot && slot.id === occupiedSlot.id
              ? {
                  ...slot,
                  busySubtaskId: waitingHead ? waitingHead.id : null,
                  lastUsedAt: now
                }
              : slot
          )
    const pinnedFacts =
      factLine && !bt.pinnedFacts.includes(factLine)
        ? [...bt.pinnedFacts, factLine]
        : bt.pinnedFacts
    return { ...bt, slots: nextSlots, pinnedFacts, updatedAt: now }
  })

  const nextSubtasks = normalizeQueueOrders(
    state.subtasks.map((item) => {
      if (item.id === subtask.id) {
        return {
          ...item,
          status: 'done' as SubtaskStatus,
          slotId: null,
          queueOrder: 0,
          updatedAt: now,
          runs: item.runs.map((run) =>
            run.id === item.activeRunId && !run.endedAt ? { ...run, endedAt: now } : run
          )
        }
      }
      if (waitingHead && item.id === waitingHead.id && occupiedSlot && promotedRun) {
        return {
          ...item,
          status: 'running' as SubtaskStatus,
          slotId: occupiedSlot.id,
          queueOrder: 0,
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
export {
  absorbOrDiscardSubtask,
  mergeBigTasksWithArchive,
  mergeSubtasksWithArchive,
  reorderBigTasks
} from './orchestration-board-mutations'
export { acceptAllRecognizedStaging, restoreArchiveSnapshot } from './orchestration-board-archive'
