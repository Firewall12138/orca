import type {
  MikuDispatchResult,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'
import { appendTurnToSubtask } from '../../shared/orchestration-board/orchestration-routing-mutations'
import { buildRoutingProfile } from '../../shared/orchestration-board/orchestration-routing-profile'
import { resolveRequestedEngineForDispatch } from '../../shared/orchestration-board/orchestration-engine-resolver'
import { recallTopRoutingCandidates } from '../../shared/orchestration-board/orchestration-routing-recall'
import { enqueueSubtaskInBigTask } from '../../shared/orchestration-board/orchestration-slot-scheduler'
import type { DispatchToMikuInput, MikuDispatcherDeps } from './orchestration-board-miku'
import {
  createOrAdoptBigTaskForRequirement,
  deliverSubtaskStateAndPrompt,
  ensureBigTaskForRequirement,
  stripStagingCard
} from './orchestration-board-miku-helpers'
import { scheduleTaskLabelRefinement } from './orchestration-board-label-refiner'
import type { StrongTriageDecision } from './orchestration-board-triage-llm'
export { executeMikuEscalation } from './orchestration-board-miku-escalation'

export async function executeAppendToSubtaskDispatch(args: {
  deps: MikuDispatcherDeps
  input: DispatchToMikuInput
  state: OrchestrationBoardState
  targetSub: SubtaskItem
  body: string
  title: string
  attachments: RichAttachment[]
  reason: string
  decisionMode: 'explicit_ref' | 'llm_router'
  confidence: number
  canSplitAsNew: boolean
  extraDomainTags?: readonly string[]
  scopeSummary?: string
  now: number
}): Promise<MikuDispatchResult | null> {
  const req = args.state.requirements.find((r) => r.id === args.targetSub.requirementId)
  const bt = args.state.bigTasks.find((b) => b.id === args.targetSub.bigTaskId)
  if (!req || !bt) {
    return null
  }
  const appended = appendTurnToSubtask(args.state, {
    subtaskId: args.targetSub.id,
    note: args.body || args.title,
    attachments: args.attachments,
    feishuOrigin: args.input.feishuOrigin ?? null,
    extraDomainTags: args.extraDomainTags,
    scopeSummary: args.scopeSummary,
    now: args.now
  })
  const deliveredInMain = await deliverSubtaskStateAndPrompt({
    deps: args.deps,
    input: args.input,
    cleanedState: stripStagingCard(appended.state, args.input.stagingCardId),
    requirement: req,
    bigTask: bt,
    subtask: appended.subtask,
    reusedSlot: appended.reusedSlot,
    extraNote: args.body || args.title,
    isFollowUpAppend: true
  })
  if (!args.deps.skipLabelRefine) {
    scheduleTaskLabelRefinement(
      {
        mode: 'subtask_and_big_task',
        bigTaskId: bt.id,
        subtaskId: appended.subtask.id,
        newInstruction: args.body || args.title
      },
      args.deps.runtime
    )
  }
  return {
    outcome: appended.reusedSlot ? 'appended_running' : 'appended_waiting',
    requirementId: req.id,
    requirementName: req.name,
    bigTaskId: bt.id,
    bigTaskTitle: bt.title,
    subtaskId: appended.subtask.id,
    subtaskSeq: appended.subtask.seq,
    stagingCardId: null,
    reason: args.reason,
    decisionMode: args.decisionMode,
    confidence: args.confidence,
    appendedRunId: appended.appendedRunId,
    pendingInstructionId: appended.pendingInstructionId,
    canSplitAsNew: args.canSplitAsNew,
    matchedTags: args.extraDomainTags ? [...args.extraDomainTags] : undefined,
    deliveredInMain,
    mikuNotified: false,
    mikuSessionId: null
  }
}

export async function executeCreateOrEphemeralDispatch(args: {
  deps: MikuDispatcherDeps
  input: DispatchToMikuInput
  state: OrchestrationBoardState
  requirement: RequirementItem
  decision: StrongTriageDecision
  fallbackTitle: string
  body: string
  attachments: RichAttachment[]
  now: number
}): Promise<MikuDispatchResult> {
  const requestedEngine = resolveRequestedEngineForDispatch(
    args.state,
    `${args.fallbackTitle}\n${args.body}`,
    args.decision.engine
  )
  const ensured =
    args.decision.action === 'create_big_task' && args.decision.newBigTaskTitle?.trim()
      ? createOrAdoptBigTaskForRequirement(args.state, {
          requirementId: args.requirement.id,
          title: args.decision.newBigTaskTitle,
          topology: args.decision.newBigTaskTopology,
          domainTags: args.decision.domainTags,
          defaultEngine: requestedEngine,
          now: args.now
        })
      : {
          ...ensureBigTaskForRequirement(
            args.state,
            args.requirement.id,
            args.decision.bigTaskId,
            args.now,
            requestedEngine
          ),
          created: false
        }
  const isEphemeral = args.decision.action === 'ephemeral_query'
  const cleanTitle = args.decision.title || args.fallbackTitle
  const routingProfile = buildRoutingProfile({
    title: cleanTitle,
    notes: args.body,
    extraDomainTags: args.decision.domainTags,
    scopeSummary: args.decision.scopeSummary,
    intentKind: isEphemeral ? 'ephemeral' : undefined,
    now: args.now
  })
  const closeCandidate = isEphemeral
    ? null
    : (recallTopRoutingCandidates(
        args.state,
        {
          title: cleanTitle,
          body: args.body,
          preferredRequirementId: args.requirement.id,
          now: args.now
        },
        3
      ).find((c) => c.bigTaskId === ensured.bigTask.id && c.score >= 1.2) ?? null)
  const enqueued = enqueueSubtaskInBigTask(ensured.state, {
    bigTaskId: ensured.bigTask.id,
    title: cleanTitle,
    notes: args.body,
    ...(requestedEngine ? { engine: requestedEngine } : {}),
    attachments: args.attachments,
    feishuOrigin: args.input.feishuOrigin ?? null,
    ephemeral: isEphemeral,
    routingProfile,
    now: args.now
  })
  const deliveredInMain = await deliverSubtaskStateAndPrompt({
    deps: args.deps,
    input: args.input,
    cleanedState: stripStagingCard(enqueued.state, args.input.stagingCardId),
    requirement: args.requirement,
    bigTask: ensured.bigTask,
    subtask: enqueued.subtask,
    reusedSlot: enqueued.reusedSlot
  })
  if (!args.deps.skipLabelRefine && !isEphemeral) {
    scheduleTaskLabelRefinement(
      {
        mode: 'big_task_only',
        bigTaskId: ensured.bigTask.id,
        subtaskId: enqueued.subtask.id,
        newInstruction: args.body || cleanTitle
      },
      args.deps.runtime
    )
  }
  return {
    outcome: isEphemeral
      ? enqueued.reusedSlot
        ? 'ephemeral_running'
        : 'enqueued_waiting'
      : enqueued.reusedSlot
        ? 'enqueued_running'
        : 'enqueued_waiting',
    requirementId: args.requirement.id,
    requirementName: args.requirement.name,
    bigTaskId: ensured.bigTask.id,
    bigTaskTitle: ensured.bigTask.title,
    ...(ensured.created ? { createdBigTask: true } : {}),
    subtaskId: enqueued.subtask.id,
    subtaskSeq: enqueued.subtask.seq,
    stagingCardId: null,
    reason: args.decision.reason || `语义路由至「${args.requirement.name}」`,
    decisionMode: 'llm_router',
    confidence: args.decision.confidence,
    suggestedMergeSubtaskId: closeCandidate?.subtask.id ?? null,
    suggestedMergeSubtaskSeq: closeCandidate?.subtask.seq ?? null,
    matchedTags: args.decision.domainTags,
    deliveredInMain,
    mikuNotified: false,
    mikuSessionId: null
  }
}
