import type {
  FeishuMessageOrigin,
  OrchestrationBoardState,
  RichAttachment,
  SessionSlot,
  SubtaskItem,
  SubtaskRun,
  SubtaskStatus
} from './orchestration-board-types'
import {
  buildRoutingProfile,
  extractEntityAliases,
  inferDomainTags
} from './orchestration-routing-profile'
import { enqueueSubtaskInBigTask, normalizeQueueOrders } from './orchestration-slot-scheduler'
import { queueInstruction } from './orchestration-instructions'
import { linkLegacyQueue } from './orchestration-subtask-chain'
import { createNonSecureContextUuid } from '../identifiers/non-secure-context-uuid'

export type AppendTurnResult = {
  state: OrchestrationBoardState
  subtask: SubtaskItem
  reusedSlot: SessionSlot | null
  appendedRunId: string | null
  pendingInstructionId?: string
}

/** Append a follow-up user instruction onto an existing subtask without creating a duplicate board card. */
export function appendTurnToSubtask(
  state: OrchestrationBoardState,
  input: {
    subtaskId: string
    note: string
    attachments?: RichAttachment[]
    feishuOrigin?: FeishuMessageOrigin | null
    extraDomainTags?: readonly string[]
    scopeSummary?: string
    now?: number
  }
): AppendTurnResult {
  const now = input.now ?? Date.now()
  const existing = state.subtasks.find((item) => item.id === input.subtaskId)
  if (!existing) {
    throw new Error(`Subtask not found: ${input.subtaskId}`)
  }
  const bigTask = state.bigTasks.find((bt) => bt.id === existing.bigTaskId)
  if (!bigTask) {
    throw new Error(`BigTask not found: ${existing.bigTaskId}`)
  }

  const currentSlot = existing.slotId
    ? (bigTask.slots.find((slot) => slot.id === existing.slotId) ?? null)
    : null
  const ownLastRun =
    existing.runs.find((r) => r.id === existing.activeRunId && r.sessionId) ??
    existing.runs.toReversed().find((r) => r.sessionId) ??
    null
  const lastSessionId = ownLastRun?.sessionId ?? null
  const lastTabId = ownLastRun?.tabId ?? null
  const matchingIdleSlot =
    bigTask.slots.find((slot) => slot.kind === 'persistent' && !slot.busySubtaskId) ?? null

  const defer = Boolean(existing.blockedBySubtaskId || existing.externalWaitId)
  if (
    existing.status === 'running' ||
    (existing.status === 'waiting' && (defer || !matchingIdleSlot))
  ) {
    const instructionId = input.feishuOrigin?.messageId ?? createNonSecureContextUuid()
    const queued = queueInstruction(state, existing.id, {
      id: instructionId,
      title: input.note.trim().slice(0, 32) || '补充附件',
      text: input.note,
      attachments: input.attachments ?? [],
      feishuOrigin: input.feishuOrigin ?? null,
      createdAt: now
    })
    const subtasks = linkLegacyQueue(queued.subtasks, [bigTask]) ?? queued.subtasks
    return {
      state: { ...queued, subtasks },
      subtask: subtasks.find((s) => s.id === existing.id)!,
      reusedSlot: null,
      pendingInstructionId: instructionId,
      appendedRunId: null
    }
  }
  const activeOrIdleSlot = defer ? null : (currentSlot ?? matchingIdleSlot)
  const runId = activeOrIdleSlot
    ? `run-${now.toString(36)}-${existing.seq}-${existing.runs.length + 1}`
    : null
  const appendedRun: SubtaskRun | null =
    activeOrIdleSlot && runId
      ? {
          id: runId,
          engine: existing.engine,
          triggerKind: lastSessionId ? 'reopen' : 'initial',
          sessionId: lastSessionId,
          tabId: lastTabId,
          startedAt: now,
          endedAt: null,
          summary: `归入追问（${activeOrIdleSlot.label}）`
        }
      : null

  const trimmedNote = input.note.trim()
  const nextNotes = trimmedNote
    ? [existing.notes.trim(), `[追加指令] ${trimmedNote}`].filter(Boolean).join('\n\n')
    : existing.notes
  const nextAttachments = input.attachments?.length
    ? [...existing.attachments, ...input.attachments]
    : existing.attachments
  const nextProfile = buildRoutingProfile({
    title: existing.title,
    notes: nextNotes,
    diffStat: existing.diffStat,
    existing: existing.routingProfile,
    extraDomainTags: input.extraDomainTags,
    scopeSummary: input.scopeSummary,
    now
  })

  const existingWaiting = state.subtasks.filter(
    (item) => item.bigTaskId === bigTask.id && item.status === 'waiting' && item.id !== existing.id
  ).length
  const nextStatus: SubtaskStatus = defer
    ? existing.status
    : activeOrIdleSlot
      ? 'running'
      : 'waiting'

  const updatedSubtask: SubtaskItem = {
    ...existing,
    status: nextStatus,
    slotId: defer ? existing.slotId : (activeOrIdleSlot?.id ?? null),
    queueOrder: activeOrIdleSlot ? 0 : existingWaiting + 1,
    question: defer ? existing.question : null,
    notes: nextNotes,
    attachments: nextAttachments,
    feishuOrigin: input.feishuOrigin ?? existing.feishuOrigin,
    runs: appendedRun ? [...existing.runs, appendedRun] : existing.runs,
    activeRunId: appendedRun ? appendedRun.id : existing.activeRunId,
    routingProfile: nextProfile,
    updatedAt: now
  }

  const nextBigTasks = state.bigTasks.map((bt) =>
    bt.id !== bigTask.id
      ? bt
      : {
          ...bt,
          updatedAt: now,
          slots: bt.slots.map((slot) =>
            activeOrIdleSlot && slot.id === activeOrIdleSlot.id
              ? {
                  ...slot,
                  busySubtaskId: existing.id,
                  sessionId: lastSessionId,
                  tabId: lastTabId,
                  lastUsedAt: now
                }
              : slot
          )
        }
  )

  const ordered = normalizeQueueOrders(
    state.subtasks.map((item) => (item.id === existing.id ? updatedSubtask : item)),
    bigTask.id
  )
  const nextSubtasks = linkLegacyQueue(ordered, [bigTask]) ?? ordered
  const resolvedSlot = activeOrIdleSlot
    ? (nextBigTasks
        .find((bt) => bt.id === bigTask.id)
        ?.slots.find((s) => s.id === activeOrIdleSlot.id) ?? activeOrIdleSlot)
    : null
  return {
    state: { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks },
    subtask: nextSubtasks.find((item) => item.id === existing.id) ?? updatedSubtask,
    reusedSlot: resolvedSlot,
    appendedRunId: runId
  }
}

/** Split an accidentally appended turn back out into its own Subtask and write negativeTags onto the source card. */
export function splitAppendedTurnToNewSubtask(
  state: OrchestrationBoardState,
  input: {
    sourceSubtaskId: string
    title: string
    body: string
    attachments?: RichAttachment[]
    negativeTerms?: readonly string[]
    now?: number
  }
): { state: OrchestrationBoardState; created: SubtaskItem } {
  const now = input.now ?? Date.now()
  const source = state.subtasks.find((item) => item.id === input.sourceSubtaskId)
  if (!source) {
    throw new Error(`Subtask not found: ${input.sourceSubtaskId}`)
  }
  const autoNegative =
    input.negativeTerms && input.negativeTerms.length > 0
      ? [...input.negativeTerms]
      : [...inferDomainTags(input.body), ...extractEntityAliases(input.body)].slice(0, 6)

  const updatedSourceState: OrchestrationBoardState = {
    ...state,
    subtasks: state.subtasks.map((sub) => {
      if (sub.id !== source.id) {
        return sub
      }
      const baseProfile =
        sub.routingProfile ??
        buildRoutingProfile({ title: sub.title, notes: sub.notes, diffStat: sub.diffStat, now })
      const mergedNeg = Array.from(
        new Set([...baseProfile.negativeTags, ...autoNegative.filter((t) => t.trim().length >= 2)])
      ).slice(0, 12)
      return {
        ...sub,
        routingProfile: { ...baseProfile, negativeTags: mergedNeg, updatedAt: now },
        updatedAt: now
      }
    })
  }

  const enqueued = enqueueSubtaskInBigTask(updatedSourceState, {
    bigTaskId: source.bigTaskId,
    title: input.title.trim() || '拆分独立任务',
    notes: input.body,
    attachments: input.attachments,
    now
  })
  const createdProfile = buildRoutingProfile({
    title: enqueued.subtask.title,
    notes: input.body,
    now
  })
  const finalState: OrchestrationBoardState = {
    ...enqueued.state,
    subtasks: enqueued.state.subtasks.map((sub) =>
      sub.id === enqueued.subtask.id ? { ...sub, routingProfile: createdProfile } : sub
    )
  }
  const created = finalState.subtasks.find((s) => s.id === enqueued.subtask.id) ?? enqueued.subtask
  return { state: finalState, created }
}
