import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  ExternalWaitDeliveryStatus,
  ExternalWaitItem,
  ExternalWaitTerminalOutcome,
  OrchestrationBoardState,
  ProbeScriptItem,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { broadcastLaunchSubtask } from './orchestration-board-miku'
import {
  inspectStructuredSessionState,
  sendPromptToStructuredSession,
  type MainSessionSendResult,
  type StructuredSessionLiveState
} from './orchestration-board-session-delivery'
import { orchestrationBoardStore } from './orchestration-board-store'

const PROBE_TIMEOUT_MS = 45_000
const BUILTIN_FAIL_PATTERN = /^\s*(?:TERMINAL_FAILED|FAILED_TERMINAL)\b/im
const BUILTIN_WAITING_MANUAL_PATTERN =
  /^\s*(?:TERMINAL_WAITING|TERMINAL_ACTION_REQUIRED|WAITING_MANUAL)\b/im
const BUILTIN_SUCCESS_PATTERN = /^\s*(?:TERMINAL_SUCCESS)\b/im
const BUILTIN_PENDING_PATTERN = /^\s*(?:PENDING|WATCHING)\b/im

export type ProbeEvaluation =
  | { kind: 'pending'; summary: string }
  | { kind: 'terminal'; outcome: ExternalWaitTerminalOutcome; summary: string }
  | { kind: 'transient_error'; summary: string }

export type ExternalWaitRuntimeDeps = {
  getState?: () => Promise<OrchestrationBoardState>
  mutate?: (
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ) => Promise<OrchestrationBoardState>
  runShell?: (command: string, cwd?: string) => Promise<{ ok: boolean; output: string }>
  inspectSession?: (sessionId: string) => Promise<StructuredSessionLiveState>
  sendToSession?: (input: { sessionId: string; prompt: string }) => Promise<MainSessionSendResult>
  emitLaunchSubtask?: (subtaskId: string) => void
  now?: () => number
}

function buildHydratedProbeEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') {
      env[k] = v
    }
  }
  if (process.platform === 'win32') {
    return env
  }
  const home = homedir()
  const extraDirs = [
    join(home, '.local', 'bin'),
    join(home, '.bitscli', 'bin'),
    join(home, '.devflow-cli', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]
  const existing = (env.PATH ?? '').split(':').filter(Boolean)
  env.PATH = [...extraDirs, ...existing]
    .filter((dir, idx, arr) => dir.length > 0 && arr.indexOf(dir) === idx)
    .join(':')
  return env
}

export async function executeShellProbe(
  command: string,
  cwd?: string
): Promise<{ ok: boolean; output: string }> {
  const isWin = process.platform === 'win32'
  try {
    const res = await runProcess({
      program: isWin ? 'cmd.exe' : '/bin/sh',
      args: isWin ? ['/c', command] : ['-c', command],
      ...(cwd ? { cwd } : {}),
      env: buildHydratedProbeEnv(),
      timeoutMs: PROBE_TIMEOUT_MS
    })
    return { ok: res.code === 0, output: `${res.stdout}${res.stderr}`.trim().slice(0, 1200) }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { ok: false, output: msg.slice(0, 1200) }
  }
}

export function resolveProbeSpec(
  state: OrchestrationBoardState,
  wait: ExternalWaitItem
): { command: string; readyPattern: string; terminalPattern: string | null } | null {
  const script: ProbeScriptItem | undefined = wait.scriptId
    ? state.probeScripts.find((item) => item.id === wait.scriptId)
    : undefined
  const command = wait.customCommand?.trim() || script?.command?.trim() || ''
  if (!command) {
    return null
  }
  return {
    command,
    readyPattern: script?.readyPattern || 'TERMINAL_SUCCESS|READY|OK|SUCCESS',
    terminalPattern: wait.terminalPattern?.trim() || null
  }
}

function safeRegExp(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i')
  } catch {
    return null
  }
}

export function evaluateProbeOutput(
  result: { ok: boolean; output: string },
  readyPattern: string,
  terminalPattern?: string | null
): ProbeEvaluation {
  const output = result.output.trim()
  if (!result.ok) {
    if (BUILTIN_FAIL_PATTERN.test(output)) {
      return { kind: 'terminal', outcome: 'failed', summary: output }
    }
    if (BUILTIN_WAITING_MANUAL_PATTERN.test(output)) {
      return { kind: 'terminal', outcome: 'waiting_manual', summary: output }
    }
    return { kind: 'transient_error', summary: output || '探针命令退出码非 0' }
  }
  if (BUILTIN_FAIL_PATTERN.test(output)) {
    return { kind: 'terminal', outcome: 'failed', summary: output }
  }
  if (BUILTIN_WAITING_MANUAL_PATTERN.test(output)) {
    return { kind: 'terminal', outcome: 'waiting_manual', summary: output }
  }
  if (BUILTIN_SUCCESS_PATTERN.test(output)) {
    return { kind: 'terminal', outcome: 'success', summary: output }
  }
  if (terminalPattern && safeRegExp(terminalPattern)?.test(output)) {
    return { kind: 'terminal', outcome: 'failed', summary: output }
  }
  if (BUILTIN_PENDING_PATTERN.test(output)) {
    return { kind: 'pending', summary: output }
  }
  if (safeRegExp(readyPattern)?.test(output)) {
    return { kind: 'terminal', outcome: 'success', summary: output }
  }
  return { kind: 'pending', summary: output || '等待目标状态' }
}

export function findSubtaskForSession(
  state: OrchestrationBoardState,
  sessionId: string
): SubtaskItem | null {
  const candidates = state.subtasks
    .filter((sub) => {
      if (sub.runs.some((run) => run.sessionId === sessionId)) {
        return true
      }
      if (sub.slotId) {
        const bt = state.bigTasks.find((item) => item.id === sub.bigTaskId)
        return bt?.slots.some((slot) => slot.id === sub.slotId && slot.sessionId === sessionId)
      }
      return false
    })
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
  return candidates.find((sub) => sub.status !== 'done') ?? candidates[0] ?? null
}

function resolveTargetSessionId(
  state: OrchestrationBoardState,
  wait: ExternalWaitItem
): { sessionId: string | null; subtask: SubtaskItem | null } {
  const subtask = wait.subtaskId
    ? (state.subtasks.find((item) => item.id === wait.subtaskId) ?? null)
    : null
  if (wait.sessionId?.trim()) {
    return { sessionId: wait.sessionId.trim(), subtask }
  }
  if (!subtask) {
    return { sessionId: null, subtask: null }
  }
  const runSessionId = subtask.runs
    .toReversed()
    .find((run) => run.sessionId?.trim())
    ?.sessionId?.trim()
  if (runSessionId) {
    return { sessionId: runSessionId, subtask }
  }
  if (subtask.slotId) {
    const bt = state.bigTasks.find((item) => item.id === subtask.bigTaskId)
    const slotSessionId = bt?.slots.find((s) => s.id === subtask.slotId)?.sessionId?.trim()
    if (slotSessionId) {
      return { sessionId: slotSessionId, subtask }
    }
  }
  return { sessionId: null, subtask }
}

export function buildExternalWaitWakePrompt(
  wait: ExternalWaitItem,
  outcome: ExternalWaitTerminalOutcome,
  probeOutput: string
): string {
  const statusLabel =
    outcome === 'success'
      ? '已成功就绪'
      : outcome === 'waiting_manual'
        ? '待人工确认/卡点'
        : outcome === 'timeout'
          ? '等待超时'
          : '执行失败'
  const customInstruction =
    outcome === 'success'
      ? wait.wakePrompt?.trim()
      : wait.failWakePrompt?.trim() || wait.wakePrompt?.trim()
  const defaultInstruction =
    outcome === 'success'
      ? '请基于上述外部等待终态结果继续推进后续步骤（如联调验收、回归或汇报）。'
      : outcome === 'waiting_manual'
        ? '外部流程当前停在待人工确认/卡点，请检查状态并告知我如何处理或协助推进。'
        : '外部流程已进入失败/超时终态，请结合上述失败摘要定位原因并给出修复或重试动作。'
  return [
    `[外部等待自动接棒 · ${statusLabel}] ${wait.title}`,
    probeOutput ? `探针终态回执：\n${probeOutput.trim()}` : '',
    `后续指令：${customInstruction || defaultInstruction}`
  ]
    .filter(Boolean)
    .join('\n\n')
}

export async function deliverWakeToSession(
  state: OrchestrationBoardState,
  wait: ExternalWaitItem,
  outcome: ExternalWaitTerminalOutcome,
  probeOutput: string,
  deps: Required<
    Pick<ExternalWaitRuntimeDeps, 'inspectSession' | 'sendToSession' | 'emitLaunchSubtask'>
  >
): Promise<{
  deliveryStatus: ExternalWaitDeliveryStatus
  deliveryMessage: string
  delivered: boolean
}> {
  const { sessionId, subtask } = resolveTargetSessionId(state, wait)
  if (!sessionId) {
    if (subtask) {
      deps.emitLaunchSubtask(subtask.id)
    }
    return {
      deliveryStatus: 'no_session',
      deliveryMessage: '未找到绑定的原生对话，仅已更新看板状态',
      delivered: false
    }
  }
  const liveState = await deps.inspectSession(sessionId)
  if (liveState.state === 'closed') {
    if (subtask) {
      deps.emitLaunchSubtask(subtask.id)
    }
    return {
      deliveryStatus: 'session_closed',
      deliveryMessage: '目标原生对话已关闭，无法自动排队；已在看板标记唤醒',
      delivered: false
    }
  }
  const prompt = buildExternalWaitWakePrompt(wait, outcome, probeOutput)
  const sent = await deps.sendToSession({ sessionId, prompt })
  if (sent.ok) {
    return {
      deliveryStatus: sent.queued ? 'queued' : 'sent',
      deliveryMessage: sent.queued
        ? liveState.state === 'attention'
          ? '对话正在等待确认，已自动加入原生队列，确认后将自动接棒'
          : '对话正在执行其他任务，已自动加入原生队列，当前轮次完成后将自动接棒'
        : liveState.state === 'working'
          ? '已向执行中的对话投递接棒消息'
          : '对话当前空闲，已立即发送接棒指令唤醒处理',
      delivered: true
    }
  }
  if (sent.sessionClosed) {
    if (subtask) {
      deps.emitLaunchSubtask(subtask.id)
    }
    return {
      deliveryStatus: 'session_closed',
      deliveryMessage: sent.error || '目标原生对话已关闭',
      delivered: false
    }
  }
  return {
    deliveryStatus: liveState.state === 'attention' ? 'skipped_attention' : 'failed',
    deliveryMessage: sent.error || '向原生对话投递接棒消息失败',
    delivered: false
  }
}

export function resolveExternalWaitDeps(
  runtime: OrcaRuntimeService | undefined,
  overrides?: ExternalWaitRuntimeDeps
): Required<ExternalWaitRuntimeDeps> {
  return {
    getState: overrides?.getState ?? (() => orchestrationBoardStore.getState()),
    mutate: overrides?.mutate ?? ((updater) => orchestrationBoardStore.mutate(updater)),
    runShell: overrides?.runShell ?? executeShellProbe,
    inspectSession:
      overrides?.inspectSession ??
      ((sessionId) => inspectStructuredSessionState(runtime, sessionId)),
    sendToSession:
      overrides?.sendToSession ?? ((input) => sendPromptToStructuredSession(runtime, input)),
    emitLaunchSubtask: overrides?.emitLaunchSubtask ?? broadcastLaunchSubtask,
    now: overrides?.now ?? (() => Date.now())
  }
}
