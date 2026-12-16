import { mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ExternalWaitItem,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  findSubtaskForSession,
  resolveExternalWaitDeps,
  type ExternalWaitRuntimeDeps
} from './orchestration-board-probe-delivery'
import { isExternalWaitInFlight, runExternalWaitProbe } from './orchestration-board-probes'
import { boardExternalWaitsInboxDir, orchestrationBoardStore } from './orchestration-board-store'

const MIN_INTERVAL_SEC = 10
const DEFAULT_INTERVAL_SEC = 30
const DEFAULT_MAX_WAIT_SEC = 3600
const PATROL_TICK_MS = 5_000
const INBOX_TICK_MS = 1_500

export type ExternalWaitInboxPayload = {
  id?: string
  dedupKey?: string | null
  title: string
  command?: string | null
  scriptId?: string | null
  readyPattern?: string | null
  terminalPattern?: string | null
  sessionId?: string | null
  subtaskId?: string | null
  requirementId?: string | null
  cwd?: string | null
  intervalSec?: number
  maxWaitSec?: number | null
  autoWake?: boolean
  wakePrompt?: string | null
  failWakePrompt?: string | null
}

/** Register an external wait submitted by a CLI/agent script into the board store (idempotent by dedupKey). */
export async function registerExternalWaitFromInbox(
  payload: ExternalWaitInboxPayload,
  overrides?: Pick<ExternalWaitRuntimeDeps, 'mutate' | 'now'>
): Promise<{ waitId: string; state: OrchestrationBoardState }> {
  const now = (overrides?.now ?? (() => Date.now()))()
  const mutate = overrides?.mutate ?? ((updater) => orchestrationBoardStore.mutate(updater))
  const cleanTitle = payload.title?.trim() || '外部等待任务'
  const cleanCommand = payload.command?.trim() || null
  const cleanSessionId = payload.sessionId?.trim() || null
  const intervalSec = Math.max(
    MIN_INTERVAL_SEC,
    Math.round(payload.intervalSec || DEFAULT_INTERVAL_SEC)
  )
  const dedupKey = payload.dedupKey?.trim() || null
  let createdWaitId =
    payload.id?.trim() || `wait-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`

  const next = await mutate((prev) => {
    const existing = dedupKey
      ? prev.externalWaits.find((w) => w.dedupKey === dedupKey && w.status === 'watching')
      : undefined
    if (existing) {
      createdWaitId = existing.id
    }
    let linkedSub = payload.subtaskId
      ? (prev.subtasks.find((s) => s.id === payload.subtaskId) ?? null)
      : null
    if (!linkedSub && cleanSessionId) {
      linkedSub = findSubtaskForSession(prev, cleanSessionId)
    }
    const requirementId =
      payload.requirementId?.trim() || linkedSub?.requirementId || prev.activeRequirementId || ''
    const waitItem: ExternalWaitItem = {
      id: createdWaitId,
      requirementId,
      subtaskId: linkedSub?.id ?? '',
      subtaskSeq: linkedSub?.seq ?? 0,
      sessionId: cleanSessionId,
      cwd: payload.cwd?.trim() || null,
      title: cleanTitle,
      scriptId: payload.scriptId?.trim() || null,
      customCommand: cleanCommand,
      wakePrompt: payload.wakePrompt?.trim() || null,
      failWakePrompt: payload.failWakePrompt?.trim() || null,
      terminalPattern: payload.terminalPattern?.trim() || null,
      dedupKey,
      status: 'watching',
      lastCheckedAt: null,
      lastOutput: '已交由 Orca 0-Token 后台探针接管轮询',
      intervalSec,
      maxWaitSec: payload.maxWaitSec ?? DEFAULT_MAX_WAIT_SEC,
      consecutiveFailures: 0,
      autoWake: payload.autoWake !== false,
      terminalOutcome: null,
      deliveryStatus: 'pending',
      deliveryMessage: null,
      deliveredAt: null,
      createdAt: existing?.createdAt ?? now
    }
    const nextWaits = existing
      ? prev.externalWaits.map((w) => (w.id === existing.id ? waitItem : w))
      : [waitItem, ...prev.externalWaits]
    const nextSubtasks = linkedSub
      ? prev.subtasks.map((sub) =>
          sub.id === linkedSub.id ? { ...sub, externalWaitId: createdWaitId, updatedAt: now } : sub
        )
      : prev.subtasks
    return { ...prev, externalWaits: nextWaits, subtasks: nextSubtasks }
  })

  return { waitId: createdWaitId, state: next }
}

/** Poll every watching external wait whose interval has elapsed. */
export async function tickDueExternalWaits(
  runtime?: OrcaRuntimeService,
  overrides?: ExternalWaitRuntimeDeps
): Promise<string[]> {
  const deps = resolveExternalWaitDeps(runtime, overrides)
  const state = await deps.getState()
  const now = deps.now()
  const due = state.externalWaits.filter((wait) => {
    if (wait.status !== 'watching' || isExternalWaitInFlight(wait.id)) {
      return false
    }
    const intervalMs = Math.max(MIN_INTERVAL_SEC, wait.intervalSec || DEFAULT_INTERVAL_SEC) * 1000
    return wait.lastCheckedAt == null || now - wait.lastCheckedAt >= intervalMs
  })
  const ranIds: string[] = []
  for (const wait of due) {
    ranIds.push(wait.id)
    await runExternalWaitProbe(wait.id, runtime, overrides).catch(() => undefined)
  }
  return ranIds
}

let patrolTimer: NodeJS.Timeout | null = null
let inboxTimer: NodeJS.Timeout | null = null
let scanningInbox = false
let runningPatrolTick = false

/** Install background 0-Token polling patrol and script inbox watcher on app startup. */
export function installExternalWaitPatrol(runtime?: OrcaRuntimeService): void {
  if (!inboxTimer) {
    const scanInbox = async () => {
      if (scanningInbox) {
        return
      }
      scanningInbox = true
      try {
        const dir = boardExternalWaitsInboxDir()
        await mkdir(dir, { recursive: true })
        const files = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort()
        for (const file of files) {
          const fullPath = join(dir, file)
          try {
            const raw = await readFile(fullPath, 'utf8')
            const payload = JSON.parse(raw) as ExternalWaitInboxPayload
            if (
              payload &&
              typeof payload.title === 'string' &&
              (payload.command || payload.scriptId)
            ) {
              const { waitId } = await registerExternalWaitFromInbox(payload)
              await unlink(fullPath).catch(() => undefined)
              void runExternalWaitProbe(waitId, runtime).catch(() => undefined)
            } else {
              await unlink(fullPath).catch(() => undefined)
            }
          } catch {
            continue
          }
        }
      } catch {
        // Ignore transient filesystem errors.
      } finally {
        scanningInbox = false
      }
    }
    void scanInbox()
    inboxTimer = setInterval(() => void scanInbox(), INBOX_TICK_MS)
  }

  if (!patrolTimer) {
    const tick = async () => {
      if (runningPatrolTick) {
        return
      }
      runningPatrolTick = true
      try {
        await tickDueExternalWaits(runtime)
      } finally {
        runningPatrolTick = false
      }
    }
    patrolTimer = setInterval(() => void tick(), PATROL_TICK_MS)
  }
}
