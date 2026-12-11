import { runProcess } from '@orca/process-host'
import type {
  ExternalWaitItem,
  OrchestrationBoardState,
  ProbeScriptItem
} from '../../shared/orchestration-board/orchestration-board-types'
import { orchestrationBoardStore } from './orchestration-board-store'

const PROBE_TIMEOUT_MS = 10_000

async function executeShellProbe(
  command: string,
  cwd?: string
): Promise<{ ok: boolean; output: string }> {
  const isWin = process.platform === 'win32'
  const bin = isWin ? 'cmd.exe' : '/bin/sh'
  const args = isWin ? ['/c', command] : ['-c', command]
  try {
    const res = await runProcess({
      program: bin,
      args,
      ...(cwd ? { cwd } : {}),
      timeoutMs: PROBE_TIMEOUT_MS
    })
    return { ok: res.code === 0, output: `${res.stdout}${res.stderr}`.trim().slice(0, 500) }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { ok: false, output: msg.slice(0, 500) }
  }
}

function resolveProbeSpec(
  state: OrchestrationBoardState,
  wait: ExternalWaitItem
): { command: string; readyPattern: string } | null {
  const script: ProbeScriptItem | undefined = wait.scriptId
    ? state.probeScripts.find((item) => item.id === wait.scriptId)
    : undefined
  const command = wait.customCommand?.trim() || script?.command?.trim() || ''
  if (!command) {
    return null
  }
  return { command, readyPattern: script?.readyPattern || 'READY|OK|SUCCESS' }
}

export async function runExternalWaitProbe(waitId: string): Promise<OrchestrationBoardState> {
  const state = await orchestrationBoardStore.getState()
  const wait = state.externalWaits.find((item) => item.id === waitId)
  if (!wait) {
    return state
  }
  const spec = resolveProbeSpec(state, wait)
  if (!spec) {
    return state
  }
  const req = state.requirements.find((item) => item.id === wait.requirementId)
  const result = await executeShellProbe(spec.command, req?.worktreePath ?? undefined)
  const matcher = new RegExp(spec.readyPattern, 'i')
  const isReady = result.ok && matcher.test(result.output)
  const now = Date.now()

  return orchestrationBoardStore.mutate((prev) => {
    const nextWaits = prev.externalWaits.map((item) =>
      item.id !== waitId
        ? item
        : {
            ...item,
            status: isReady
              ? ('ready' as const)
              : result.ok
                ? ('watching' as const)
                : ('failed' as const),
            lastCheckedAt: now,
            lastOutput: result.output || (isReady ? '探针就绪' : '等待目标状态')
          }
    )
    const nextSubtasks =
      isReady && wait.autoWake
        ? prev.subtasks.map((sub) =>
            sub.id !== wait.subtaskId
              ? sub
              : {
                  ...sub,
                  status:
                    sub.status === 'blocked' || sub.status === 'waiting'
                      ? ('running' as const)
                      : sub.status,
                  notes: [sub.notes, `[0-Token 探针就绪] ${wait.title}: ${result.output}`]
                    .filter(Boolean)
                    .join('\n'),
                  updatedAt: now
                }
          )
        : prev.subtasks
    return { ...prev, externalWaits: nextWaits, subtasks: nextSubtasks }
  })
}

export async function wakeExternalWaitManually(waitId: string): Promise<OrchestrationBoardState> {
  const now = Date.now()
  return orchestrationBoardStore.mutate((prev) => {
    const target = prev.externalWaits.find((item) => item.id === waitId)
    if (!target) {
      return prev
    }
    return {
      ...prev,
      externalWaits: prev.externalWaits.map((item) =>
        item.id === waitId
          ? {
              ...item,
              status: 'ready' as const,
              lastCheckedAt: now,
              lastOutput: '已手动唤醒关联任务'
            }
          : item
      ),
      subtasks: prev.subtasks.map((sub) =>
        sub.id !== target.subtaskId
          ? sub
          : {
              ...sub,
              status: sub.status === 'done' ? 'done' : ('running' as const),
              externalWaitId: null,
              notes: [sub.notes, `[外部依赖已就绪] ${target.title}`].filter(Boolean).join('\n'),
              updatedAt: now
            }
      )
    }
  })
}
