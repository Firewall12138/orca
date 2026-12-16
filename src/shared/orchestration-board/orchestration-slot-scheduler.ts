import type {
  EngineSelection,
  OrchestrationBoardState,
  RichAttachment,
  SessionSlot,
  SubtaskItem,
  SubtaskRun,
  TaskRoutingProfile
} from './orchestration-board-types'
import { buildRoutingProfile } from './orchestration-routing-profile'
import { advanceInstruction } from './orchestration-instructions'
import { completeSubtaskAndPromoteNext as completeSubtaskImpl } from './orchestration-board-complete'
import {
  attachSubtaskToChain,
  collectSubtaskChainStacks,
  findChainTail,
  findDirectWaitingChild,
  spliceSubtaskOutOfChain
} from './orchestration-subtask-chain'

export {
  attachSubtaskToChain,
  collectSubtaskChainStacks,
  findChainTail,
  findDirectWaitingChild,
  spliceSubtaskOutOfChain
}

function makeId(prefix: string, now: number, suffix: string | number): string {
  return `${prefix}-${now.toString(36)}-${suffix}`
}

function makeTempSlot(
  id: string,
  label: string,
  busySubtaskId: string,
  engine: EngineSelection,
  now: number
): SessionSlot {
  return {
    id,
    label,
    kind: 'temporary',
    busySubtaskId,
    sessionId: null,
    tabId: null,
    engine,
    lastUsedAt: now
  }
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

/**
 * Intake into a BigTask:
 * - If `blockedBySubtaskId` is specified, append to the tail of that 1:1 serial chain (`waiting`).
 * - Otherwise start immediately in `running` with a dedicated fresh session (using an idle slot or allocating a concurrent slot).
 */
export function enqueueSubtaskInBigTask(
  state: OrchestrationBoardState,
  input: {
    bigTaskId: string
    title: string
    notes?: string
    engine?: EngineSelection
    attachments?: RichAttachment[]
    feishuOrigin?: SubtaskItem['feishuOrigin']
    ephemeral?: boolean
    routingProfile?: TaskRoutingProfile
    blockedBySubtaskId?: string | null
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
  const chainTail = input.blockedBySubtaskId
    ? findChainTail(state.subtasks, input.blockedBySubtaskId)
    : null
  const isChainedWait = Boolean(chainTail && chainTail.status !== 'done')
  const idlePersistentSlot = !isChainedWait
    ? bigTask.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId)
    : null
  const allocatedTempSlot: SessionSlot | null =
    !isChainedWait && !idlePersistentSlot
      ? makeTempSlot(
          `slot-tmp-${now.toString(36)}-${seq}`,
          `并行 #${bigTask.slots.filter((s) => s.kind === 'temporary').length + 1}`,
          subtaskId,
          engine,
          now
        )
      : null
  const activeSlot = idlePersistentSlot ?? allocatedTempSlot

  const initialRun: SubtaskRun | null = activeSlot
    ? {
        id: makeId('run', now, seq),
        engine,
        triggerKind: 'initial',
        sessionId: null,
        tabId: null,
        startedAt: now,
        endedAt: null,
        summary: `在 ${activeSlot.label} 开启独立会话`
      }
    : null

  const existingWaiting = state.subtasks.filter(
    (item) => item.bigTaskId === bigTask.id && item.status === 'waiting'
  ).length
  const cleanTitle = input.title.trim() || `任务 #${seq}`
  const cleanNotes = input.notes?.trim() ?? ''
  const routingProfile =
    input.routingProfile ??
    buildRoutingProfile({
      title: cleanTitle,
      notes: cleanNotes,
      intentKind: input.ephemeral ? 'ephemeral' : undefined,
      now
    })

  const subtask: SubtaskItem = {
    id: subtaskId,
    seq,
    requirementId: bigTask.requirementId,
    bigTaskId: isChainedWait && chainTail ? chainTail.bigTaskId : bigTask.id,
    title: cleanTitle,
    status: activeSlot ? 'running' : 'waiting',
    engine,
    slotId: activeSlot ? activeSlot.id : null,
    queueOrder: activeSlot ? 0 : existingWaiting + 1,
    ...(isChainedWait && chainTail ? { blockedBySubtaskId: chainTail.id } : {}),
    runs: initialRun ? [initialRun] : [],
    activeRunId: initialRun?.id ?? null,
    externalWaitId: null,
    diffStat: null,
    question: null,
    replyDraft: null,
    feishuOrigin: input.feishuOrigin ?? null,
    attachments: input.attachments ? [...input.attachments] : [],
    notes: cleanNotes,
    ...(input.ephemeral ? { ephemeral: true } : {}),
    routingProfile,
    createdAt: now,
    updatedAt: now
  }

  const updatedBigTasks = state.bigTasks.map((bt) =>
    bt.id !== bigTask.id
      ? bt
      : {
          ...bt,
          updatedAt: now,
          slots: allocatedTempSlot
            ? [...bt.slots, allocatedTempSlot]
            : bt.slots.map((slot) =>
                idlePersistentSlot && slot.id === idlePersistentSlot.id
                  ? {
                      ...slot,
                      busySubtaskId: subtask.id,
                      sessionId: null,
                      tabId: null,
                      engine,
                      lastUsedAt: now
                    }
                  : slot
              )
        }
  )

  const nextState: OrchestrationBoardState = {
    ...state,
    nextSeq: seq + 1,
    bigTasks: updatedBigTasks,
    subtasks: normalizeQueueOrders([...state.subtasks, subtask], subtask.bigTaskId)
  }
  const updatedSlot = activeSlot
    ? {
        ...activeSlot,
        busySubtaskId: subtask.id,
        sessionId: null,
        tabId: null,
        engine,
        lastUsedAt: now
      }
    : null
  return { state: nextState, subtask, reusedSlot: updatedSlot }
}

/** Complete subtask: reclaim temporary slot, then advance its direct chained child (or legacy waiting head). */
export function completeSubtaskAndPromoteNext(
  state: OrchestrationBoardState,
  subtaskId: string,
  summary?: string,
  now = Date.now()
): { state: OrchestrationBoardState; promotedSubtaskId: string | null } {
  if (state.subtasks.find((sub) => sub.id === subtaskId)?.pendingInstructions?.length) {
    return advanceInstruction(state, subtaskId, now)
  }
  return completeSubtaskImpl(state, subtaskId, summary, now, normalizeQueueOrders)
}
export {
  absorbOrDiscardSubtask,
  mergeBigTasksWithArchive,
  mergeSubtasksWithArchive,
  reorderBigTasks
} from './orchestration-board-mutations'
export {
  acceptAllRecognizedStaging,
  restoreArchiveSnapshot,
  triggerUrgentParallelSlot
} from './orchestration-board-archive'
