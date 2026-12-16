import type {
  ExternalWaitDeliveryStatus,
  ExternalWaitItem,
  ExternalWaitTerminalOutcome,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  deliverWakeToSession,
  evaluateProbeOutput,
  resolveExternalWaitDeps,
  resolveProbeSpec,
  type ExternalWaitRuntimeDeps
} from './orchestration-board-probe-delivery'

export {
  buildExternalWaitWakePrompt,
  evaluateProbeOutput,
  executeShellProbe,
  type ExternalWaitRuntimeDeps,
  type ProbeEvaluation
} from './orchestration-board-probe-delivery'
export {
  installExternalWaitPatrol,
  registerExternalWaitFromInbox,
  tickDueExternalWaits,
  type ExternalWaitInboxPayload
} from './orchestration-board-probe-patrol'

const DEFAULT_MAX_WAIT_SEC = 3600
const MAX_CONSECUTIVE_FAILURES = 5

const inFlightWaitIds = new Set<string>()

export function isExternalWaitInFlight(waitId: string): boolean {
  return inFlightWaitIds.has(waitId)
}

export async function runExternalWaitProbe(
  waitId: string,
  runtime?: OrcaRuntimeService,
  overrides?: ExternalWaitRuntimeDeps
): Promise<OrchestrationBoardState> {
  const deps = resolveExternalWaitDeps(runtime, overrides)
  if (inFlightWaitIds.has(waitId)) {
    return deps.getState()
  }
  inFlightWaitIds.add(waitId)
  try {
    const state = await deps.getState()
    const wait = state.externalWaits.find((item) => item.id === waitId)
    if (!wait) {
      return state
    }
    const now = deps.now()
    const maxWaitSec = wait.maxWaitSec ?? DEFAULT_MAX_WAIT_SEC
    if (wait.status === 'watching' && maxWaitSec > 0 && now - wait.createdAt >= maxWaitSec * 1000) {
      return finalizeExternalWaitTerminal(
        state,
        wait,
        'timeout',
        `超过最大等待时长（${maxWaitSec}s），已停止轮询`,
        now,
        deps
      )
    }
    const spec = resolveProbeSpec(state, wait)
    if (!spec) {
      return state
    }
    const req = wait.requirementId
      ? state.requirements.find((item) => item.id === wait.requirementId)
      : undefined
    const cwd = wait.cwd?.trim() || req?.worktreePath || undefined
    const result = await deps.runShell(spec.command, cwd)
    const evaluation = evaluateProbeOutput(result, spec.readyPattern, spec.terminalPattern)

    if (evaluation.kind === 'pending') {
      return deps.mutate((prev) => ({
        ...prev,
        externalWaits: prev.externalWaits.map((item) =>
          item.id !== waitId
            ? item
            : {
                ...item,
                status: 'watching' as const,
                consecutiveFailures: 0,
                lastCheckedAt: now,
                lastOutput: evaluation.summary
              }
        )
      }))
    }

    if (evaluation.kind === 'transient_error') {
      const nextFailures = (wait.consecutiveFailures ?? 0) + 1
      if (nextFailures < MAX_CONSECUTIVE_FAILURES) {
        return deps.mutate((prev) => ({
          ...prev,
          externalWaits: prev.externalWaits.map((item) =>
            item.id !== waitId
              ? item
              : {
                  ...item,
                  status: 'watching' as const,
                  consecutiveFailures: nextFailures,
                  lastCheckedAt: now,
                  lastOutput: `[瞬态异常 ${nextFailures}/${MAX_CONSECUTIVE_FAILURES}，稍后重试] ${evaluation.summary}`
                }
          )
        }))
      }
      return finalizeExternalWaitTerminal(
        state,
        wait,
        'failed',
        `探针连续 ${nextFailures} 次执行异常：${evaluation.summary}`,
        now,
        deps
      )
    }

    return finalizeExternalWaitTerminal(
      state,
      wait,
      evaluation.outcome,
      evaluation.summary,
      now,
      deps
    )
  } finally {
    inFlightWaitIds.delete(waitId)
  }
}

async function finalizeExternalWaitTerminal(
  state: OrchestrationBoardState,
  wait: ExternalWaitItem,
  outcome: ExternalWaitTerminalOutcome,
  summary: string,
  now: number,
  deps: Required<ExternalWaitRuntimeDeps>
): Promise<OrchestrationBoardState> {
  const alreadyDelivered = Boolean(wait.deliveredAt)
  let deliveryStatus: ExternalWaitDeliveryStatus = wait.deliveryStatus ?? 'pending'
  let deliveryMessage = wait.deliveryMessage ?? ''
  let deliveredAt = wait.deliveredAt ?? null

  if (wait.autoWake && !alreadyDelivered) {
    const delivery = await deliverWakeToSession(state, wait, outcome, summary, deps)
    deliveryStatus = delivery.deliveryStatus
    deliveryMessage = delivery.deliveryMessage
    if (delivery.delivered) {
      deliveredAt = now
    }
  }

  const waitStatus: ExternalWaitItem['status'] = outcome === 'success' ? 'ready' : 'failed'
  const notePrefix =
    outcome === 'success'
      ? '[0-Token 探针就绪]'
      : outcome === 'waiting_manual'
        ? '[0-Token 探针待人工确认]'
        : outcome === 'timeout'
          ? '[0-Token 探针超时]'
          : '[0-Token 探针终态失败]'

  return deps.mutate((prev) => {
    const nextWaits = prev.externalWaits.map((item) =>
      item.id !== wait.id
        ? item
        : {
            ...item,
            status: waitStatus,
            terminalOutcome: outcome,
            consecutiveFailures: 0,
            lastCheckedAt: now,
            lastOutput: summary,
            deliveryStatus,
            deliveryMessage,
            deliveredAt
          }
    )
    const nextSubtasks =
      wait.subtaskId && wait.autoWake
        ? prev.subtasks.map((sub) =>
            sub.id !== wait.subtaskId
              ? sub
              : {
                  ...sub,
                  status:
                    outcome === 'waiting_manual'
                      ? ('awaiting_reply' as const)
                      : sub.status === 'blocked' ||
                          sub.status === 'waiting' ||
                          sub.status === 'reviewing'
                        ? ('running' as const)
                        : sub.status,
                  externalWaitId: sub.externalWaitId === wait.id ? null : sub.externalWaitId,
                  notes: [
                    sub.notes,
                    `${notePrefix} ${wait.title}: ${summary}${deliveryMessage ? ` (${deliveryMessage})` : ''}`
                  ]
                    .filter(Boolean)
                    .join('\n'),
                  updatedAt: now
                }
          )
        : prev.subtasks
    return { ...prev, externalWaits: nextWaits, subtasks: nextSubtasks }
  })
}

export async function wakeExternalWaitManually(
  waitId: string,
  runtime?: OrcaRuntimeService,
  overrides?: ExternalWaitRuntimeDeps
): Promise<OrchestrationBoardState> {
  const deps = resolveExternalWaitDeps(runtime, overrides)
  const state = await deps.getState()
  const wait = state.externalWaits.find((item) => item.id === waitId)
  if (!wait) {
    return state
  }
  const now = deps.now()
  const delivery = await deliverWakeToSession(
    state,
    wait,
    'success',
    wait.lastOutput || '已手动唤醒外部等待',
    deps
  )
  return deps.mutate((prev) => ({
    ...prev,
    externalWaits: prev.externalWaits.map((item) =>
      item.id === waitId
        ? {
            ...item,
            status: 'ready' as const,
            terminalOutcome: 'success' as const,
            lastCheckedAt: now,
            lastOutput: item.lastOutput || '已手动唤醒关联任务',
            deliveryStatus: delivery.deliveryStatus,
            deliveryMessage: delivery.deliveryMessage,
            deliveredAt: delivery.delivered ? now : (item.deliveredAt ?? null)
          }
        : item
    ),
    subtasks: wait.subtaskId
      ? prev.subtasks.map((sub) =>
          sub.id !== wait.subtaskId
            ? sub
            : {
                ...sub,
                status: sub.status === 'done' ? 'done' : ('running' as const),
                externalWaitId: sub.externalWaitId === waitId ? null : sub.externalWaitId,
                notes: [sub.notes, `[外部依赖已就绪] ${wait.title} (${delivery.deliveryMessage})`]
                  .filter(Boolean)
                  .join('\n'),
                updatedAt: now
              }
        )
      : prev.subtasks
  }))
}
