import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import { redactCredentialAssignments } from '../observability/credential-assignment-redaction'
import type {
  EngineSelection,
  OrchestrationBoardState,
  SubtaskInstruction
} from './orchestration-board-types'
import { transitionSubtaskStatus } from './orchestration-board-transitions'
import { enqueueSubtaskInBigTask } from './orchestration-slot-scheduler'

export function boardPreview(text: string): string {
  const safe = redactSecretLike(redactCredentialAssignments(text))
    .replace(/(?:set-)?cookie\s*[:=].*/gi, '[已过滤]')
    .trim()
  return safe.length <= 1200 ? safe : `${safe.slice(0, 600)}\n…\n${safe.slice(-600)}`
}

export function queueInstruction(
  state: OrchestrationBoardState,
  subtaskId: string,
  instruction: SubtaskInstruction
): OrchestrationBoardState {
  const sub = state.subtasks.find((s) => s.id === subtaskId)
  if (
    !sub ||
    sub.status === 'done' ||
    (!instruction.text.trim() && !instruction.attachments.length)
  ) {
    return state
  }
  if (
    sub.pendingInstructions?.some((item) => item.id === instruction.id) ||
    sub.runs.some((run) => run.instruction?.id === instruction.id)
  ) {
    return state
  }
  return {
    ...state,
    subtasks: state.subtasks.map((item) =>
      item.id !== subtaskId
        ? item
        : {
            ...item,
            pendingInstructions: [...(item.pendingInstructions ?? []), instruction],
            updatedAt: instruction.createdAt
          }
    )
  }
}

// A queued instruction becomes a run, never a second session owner.
export function advanceInstruction(
  state: OrchestrationBoardState,
  subtaskId: string,
  now: number
): { state: OrchestrationBoardState; promotedSubtaskId: string | null } {
  const sub = state.subtasks.find((s) => s.id === subtaskId)
  const instruction = sub?.pendingInstructions?.[0]
  if (
    !sub ||
    !instruction ||
    sub.status !== 'reviewing' ||
    sub.externalWaitId ||
    sub.question ||
    sub.blockedBySubtaskId
  ) {
    return { state, promotedSubtaskId: null }
  }
  const started = transitionSubtaskStatus(state, sub.id, 'running', now)
  if (!started.needsDispatch) {
    return { state, promotedSubtaskId: null }
  }
  return {
    promotedSubtaskId: sub.id,
    state: {
      ...started.state,
      subtasks: started.state.subtasks.map((item) =>
        item.id !== sub.id
          ? item
          : {
              ...item,
              pendingInstructions: item.pendingInstructions?.slice(1),
              feishuOrigin: instruction.feishuOrigin ?? item.feishuOrigin,
              runs: item.runs.map((run) =>
                run.id !== item.activeRunId
                  ? run
                  : {
                      ...run,
                      instruction,
                      triggerKind: 'relay' as const,
                      summary: instruction.title,
                      awaitingDispatch: true
                    }
              )
            }
      )
    }
  }
}

export function forkInstruction(
  state: OrchestrationBoardState,
  subtaskId: string,
  instructionId: string,
  options: {
    engine?: EngineSelection
    note?: string
    attachments?: SubtaskInstruction['attachments']
    now?: number
  }
) {
  const parent = state.subtasks.find((item) => item.id === subtaskId)
  const instruction = parent?.pendingInstructions?.find((item) => item.id === instructionId)
  if (!parent || !instruction) {
    return null
  }
  const previous = parent.runs.findLast((run) => run.resultPreview)
  const next = enqueueSubtaskInBigTask(
    {
      ...state,
      subtasks: state.subtasks.map((item) =>
        item !== parent
          ? item
          : {
              ...item,
              pendingInstructions: item.pendingInstructions?.filter(
                (entry) => entry.id !== instructionId
              ),
              updatedAt: options.now ?? Date.now()
            }
      )
    },
    {
      bigTaskId: parent.bigTaskId,
      title: instruction.title,
      notes: [
        `来自 #${parent.seq}「${parent.title}」的并行指令。`,
        previous?.resultPreview ? `最近一轮记录（仅供参考）：${previous.resultPreview}` : '',
        instruction.text,
        options.note?.trim()
      ]
        .filter(Boolean)
        .join('\n\n'),
      engine: options.engine ?? parent.engine,
      attachments: [...instruction.attachments, ...(options.attachments ?? [])],
      feishuOrigin: instruction.feishuOrigin,
      now: options.now
    }
  )
  return next
}
