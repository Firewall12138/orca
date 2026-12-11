import type {
  ArchiveSnapshotEntry,
  OrchestrationBoardState,
  RichAttachment
} from './orchestration-board-types'
import { normalizeQueueOrders } from './orchestration-slot-scheduler'

function makeId(prefix: string, now: number, suffix: string | number): string {
  return `${prefix}-${now.toString(36)}-${suffix}`
}

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function reorderBigTasks(
  state: OrchestrationBoardState,
  sourceId: string,
  targetId: string,
  placement: 'before' | 'after'
): OrchestrationBoardState {
  if (sourceId === targetId) {
    return state
  }
  const source = state.bigTasks.find((bt) => bt.id === sourceId)
  const target = state.bigTasks.find((bt) => bt.id === targetId)
  if (!source || !target || source.requirementId !== target.requirementId) {
    return state
  }
  const siblings = state.bigTasks
    .filter((bt) => bt.requirementId === source.requirementId && bt.id !== sourceId)
    .sort((a, b) => a.order - b.order)
  const targetIdx = siblings.findIndex((bt) => bt.id === targetId)
  if (targetIdx === -1) {
    return state
  }
  siblings.splice(placement === 'before' ? targetIdx : targetIdx + 1, 0, source)
  const orderById = new Map(siblings.map((bt, idx) => [bt.id, idx]))
  return {
    ...state,
    bigTasks: state.bigTasks.map((bt) =>
      orderById.has(bt.id) ? { ...bt, order: orderById.get(bt.id)! } : bt
    )
  }
}

export function mergeBigTasksWithArchive(
  state: OrchestrationBoardState,
  input: {
    sourceId: string
    targetId: string
    reason?: string
    attachments?: RichAttachment[]
    now?: number
  }
): OrchestrationBoardState {
  const now = input.now ?? Date.now()
  if (input.sourceId === input.targetId) {
    return state
  }
  const source = state.bigTasks.find((bt) => bt.id === input.sourceId)
  const target = state.bigTasks.find((bt) => bt.id === input.targetId)
  if (!source || !target) {
    return state
  }
  const sourceSubtasks = state.subtasks.filter((item) => item.bigTaskId === source.id)
  const archiveEntry: ArchiveSnapshotEntry = {
    id: makeId('arc', now, state.archive.length + 1),
    kind: 'merged_big_task',
    title: source.title,
    reason: input.reason?.trim() || `已并入大任务「${target.title}」`,
    targetId: target.id,
    targetLabel: target.title,
    archivedAt: now,
    snapshot: {
      bigTask: cloneSnapshot(source),
      subtasks: cloneSnapshot(sourceSubtasks),
      attachments: input.attachments ? cloneSnapshot(input.attachments) : []
    }
  }
  const mergedFacts = [
    ...target.pinnedFacts,
    ...source.pinnedFacts.filter((fact) => !target.pinnedFacts.includes(fact)),
    ...(input.reason?.trim() ? [`合并自「${source.title}」：${input.reason.trim()}`] : [])
  ]
  const nextBigTasks = state.bigTasks
    .filter((bt) => bt.id !== source.id)
    .map((bt) => (bt.id !== target.id ? bt : { ...bt, pinnedFacts: mergedFacts, updatedAt: now }))
  const movedSubtasks = normalizeQueueOrders(
    state.subtasks.map((item) =>
      item.bigTaskId !== source.id
        ? item
        : { ...item, bigTaskId: target.id, requirementId: target.requirementId, updatedAt: now }
    ),
    target.id
  )
  return {
    ...state,
    bigTasks: nextBigTasks,
    subtasks: movedSubtasks,
    archive: [archiveEntry, ...state.archive]
  }
}

export function mergeSubtasksWithArchive(
  state: OrchestrationBoardState,
  input: {
    sourceId: string
    targetId: string
    reason?: string
    attachments?: RichAttachment[]
    now?: number
  }
): OrchestrationBoardState {
  const now = input.now ?? Date.now()
  if (input.sourceId === input.targetId) {
    return state
  }
  const source = state.subtasks.find((item) => item.id === input.sourceId)
  const target = state.subtasks.find((item) => item.id === input.targetId)
  if (!source || !target) {
    return state
  }
  const archiveEntry: ArchiveSnapshotEntry = {
    id: makeId('arc', now, state.archive.length + 1),
    kind: 'merged_subtask',
    title: `#${source.seq} ${source.title}`,
    reason: input.reason?.trim() || `已合流至 #${target.seq} ${target.title}`,
    targetId: target.id,
    targetLabel: `#${target.seq} ${target.title}`,
    archivedAt: now,
    snapshot: {
      subtask: cloneSnapshot(source),
      attachments: input.attachments ? cloneSnapshot(input.attachments) : []
    }
  }
  const mergedNotes = [
    target.notes,
    `[合并自 #${source.seq} ${source.title}] ${input.reason?.trim() || source.notes}`.trim()
  ]
    .filter(Boolean)
    .join('\n\n')
  const nextBigTasks = state.bigTasks.map((bt) => ({
    ...bt,
    slots: bt.slots
      .filter((slot) => !(slot.kind === 'temporary' && slot.busySubtaskId === source.id))
      .map((slot) => (slot.busySubtaskId === source.id ? { ...slot, busySubtaskId: null } : slot))
  }))
  const nextSubtasks = normalizeQueueOrders(
    state.subtasks
      .filter((item) => item.id !== source.id)
      .map((item) =>
        item.id !== target.id
          ? item
          : {
              ...item,
              notes: mergedNotes,
              runs: [...item.runs, ...source.runs],
              attachments: [
                ...item.attachments,
                ...source.attachments,
                ...(input.attachments ?? [])
              ],
              updatedAt: now
            }
      ),
    source.bigTaskId
  )
  return {
    ...state,
    bigTasks: nextBigTasks,
    subtasks: nextSubtasks,
    archive: [archiveEntry, ...state.archive]
  }
}

export function absorbOrDiscardSubtask(
  state: OrchestrationBoardState,
  input: {
    subtaskId: string
    mode: 'absorb' | 'delete'
    targetBigTaskId?: string
    reason?: string
    attachments?: RichAttachment[]
    now?: number
  }
): OrchestrationBoardState {
  const now = input.now ?? Date.now()
  const subtask = state.subtasks.find((item) => item.id === input.subtaskId)
  if (!subtask) {
    return state
  }
  const targetBtId = input.targetBigTaskId ?? subtask.bigTaskId
  const targetBt = state.bigTasks.find((bt) => bt.id === targetBtId) ?? null
  const archiveEntry: ArchiveSnapshotEntry = {
    id: makeId('arc', now, state.archive.length + 1),
    kind: input.mode === 'absorb' ? 'absorbed_subtask' : 'deleted_subtask',
    title: `#${subtask.seq} ${subtask.title}`,
    reason:
      input.reason?.trim() ||
      (input.mode === 'absorb' ? `结论已吸收至「${targetBt?.title ?? '大任务'}」` : '安全移出看板'),
    targetId: input.mode === 'absorb' ? targetBtId : null,
    targetLabel: input.mode === 'absorb' ? (targetBt?.title ?? null) : null,
    archivedAt: now,
    snapshot: {
      subtask: cloneSnapshot(subtask),
      attachments: input.attachments ? cloneSnapshot(input.attachments) : []
    }
  }
  const factLine =
    input.mode === 'absorb'
      ? `[吸收 #${subtask.seq}] ${subtask.title}${input.reason?.trim() ? `：${input.reason.trim()}` : ''}`
      : ''
  const nextBigTasks = state.bigTasks.map((bt) => ({
    ...bt,
    pinnedFacts: factLine && bt.id === targetBtId ? [...bt.pinnedFacts, factLine] : bt.pinnedFacts,
    slots: bt.slots
      .filter((slot) => !(slot.kind === 'temporary' && slot.busySubtaskId === subtask.id))
      .map((slot) => (slot.busySubtaskId === subtask.id ? { ...slot, busySubtaskId: null } : slot))
  }))
  return {
    ...state,
    bigTasks: nextBigTasks,
    subtasks: normalizeQueueOrders(
      state.subtasks.filter((item) => item.id !== subtask.id),
      subtask.bigTaskId
    ),
    externalWaits: state.externalWaits.filter((wait) => wait.subtaskId !== subtask.id),
    archive: [archiveEntry, ...state.archive]
  }
}
