import { createHash } from 'node:crypto'
import { structuredAgentSessionSendBody } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { RichAttachment } from '../../shared/orchestration-board/orchestration-board-types'
import { requireStructuredHost } from '../bots/bot-chat-session'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'

export type MainSessionSendResult = {
  ok: boolean
  sessionId: string
  queued?: boolean
  sessionClosed?: boolean
  deduplicated?: boolean
  error?: string
}

export type StructuredSessionLiveState = {
  state: 'working' | 'attention' | 'idle' | 'closed' | 'unavailable'
  visible: boolean
  working: boolean
  pendingAttention: boolean
  detail?: string
}

const DELIVERY_DEDUP_WINDOW_MS = 90_000
const recentSessionDeliveries = new Map<string, number>()

function computeDeliveryFingerprint(
  sessionId: string,
  prompt: string,
  attachments?: readonly RichAttachment[]
): string {
  const normalized = prompt.replace(/\s+/g, ' ').trim()
  const attKey = (attachments ?? [])
    .map((att) => att.path || att.name)
    .sort()
    .join('|')
  return createHash('sha256').update(`${sessionId}\n${normalized}\n${attKey}`).digest('hex')
}

export function clearSessionDeliveryDedupCache(): void {
  recentSessionDeliveries.clear()
}

/** Inspect live execution state of a structured session so external waits can decide immediate send vs queue. */
export async function inspectStructuredSessionState(
  runtime: OrcaRuntimeService | undefined,
  sessionId: string
): Promise<StructuredSessionLiveState> {
  if (!runtime || !sessionId) {
    return { state: 'unavailable', visible: false, working: false, pendingAttention: false }
  }
  try {
    const host = await requireStructuredHost(runtime)
    const visible = host.deps.store.isSessionTabVisible(sessionId)
    if (!visible) {
      return { state: 'closed', visible: false, working: false, pendingAttention: false }
    }
    const work = await host.currentWork(sessionId).catch(() => null)
    const working = Boolean(work?.working)
    let pendingAttention = false
    let detail: string | undefined
    if (!working) {
      const page = await host.reads.agentReadPage(sessionId, 6).catch(() => null)
      const pending = page?.entries.find(
        (
          entry
        ): entry is Extract<(typeof page.entries)[number], { kind: 'approval' | 'question' }> =>
          (entry.kind === 'approval' || entry.kind === 'question') && entry.pending
      )
      if (pending) {
        pendingAttention = true
        detail = pending.text.trim().slice(0, 120)
      }
    }
    const state = working ? 'working' : pendingAttention ? 'attention' : 'idle'
    return { state, visible: true, working, pendingAttention, ...(detail ? { detail } : {}) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { state: 'unavailable', visible: false, working: false, pendingAttention: false, detail }
  }
}

/** Deliver a follow-up prompt directly into an existing structured session (including idle-evicted hot slots). */
export async function sendPromptToStructuredSession(
  runtime: OrcaRuntimeService | undefined,
  input: {
    sessionId: string
    prompt: string
    attachments?: readonly RichAttachment[]
  }
): Promise<MainSessionSendResult> {
  if (!runtime) {
    return { ok: false, sessionId: input.sessionId, error: 'Orca 运行时未就绪' }
  }
  const now = Date.now()
  for (const [key, at] of recentSessionDeliveries) {
    if (now - at > DELIVERY_DEDUP_WINDOW_MS) {
      recentSessionDeliveries.delete(key)
    }
  }
  const fingerprint = computeDeliveryFingerprint(input.sessionId, input.prompt, input.attachments)
  if (recentSessionDeliveries.has(fingerprint)) {
    return { ok: true, sessionId: input.sessionId, deduplicated: true }
  }
  try {
    const host = await requireStructuredHost(runtime)
    if (!host.deps.store.isSessionTabVisible(input.sessionId)) {
      return {
        ok: false,
        sessionId: input.sessionId,
        sessionClosed: true,
        error: '原热槽位绑定会话已关闭，将自动新开原生对话'
      }
    }
    const record = host.deps.store.requireWritableRecord(input.sessionId)
    const imageAttachments = (input.attachments ?? [])
      .filter(
        (att): att is RichAttachment & { path: string } => att.kind === 'image' && Boolean(att.path)
      )
      .map((att) => ({ path: att.path, previewUri: att.previewDataUrl ?? att.path }))
    const body = structuredAgentSessionSendBody(input.prompt, imageAttachments)
    const outcome = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: input.sessionId,
      callerKey: 'orchestration-board',
      admissionOnly: true,
      turn: {
        body,
        operationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: record.lease.runtimeFence,
        delivery: 'queue',
        personsMessage: true
      }
    })
    if (outcome.kind === 'refused') {
      return {
        ok: false,
        sessionId: input.sessionId,
        error: outcome.refusal.message || outcome.refusal.code
      }
    }
    recentSessionDeliveries.set(fingerprint, now)
    return {
      ok: true,
      sessionId: input.sessionId,
      ...(outcome.kind === 'queued' ? { queued: true } : {})
    }
  } catch (error) {
    return {
      ok: false,
      sessionId: input.sessionId,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

/** Read the untruncated tail of the latest assistant reply for accurate turn-outcome classification. */
export async function readStructuredSessionLastReply(
  runtime: OrcaRuntimeService | undefined,
  sessionId: string
): Promise<string | null> {
  if (!runtime || !sessionId) {
    return null
  }
  try {
    const host = await requireStructuredHost(runtime)
    const page = await host.reads.agentReadPage(sessionId, 8)
    for (let i = page.entries.length - 1; i >= 0; i -= 1) {
      const entry = page.entries[i]
      if (entry?.kind === 'message' && entry.role === 'user') {
        return ''
      }
      if ((entry?.kind === 'approval' || entry?.kind === 'question') && entry.pending) {
        return `待确认：${entry.text.trim()}`
      }
      if (entry?.kind === 'error' && entry.text.trim()) {
        return `执行失败：${entry.text.trim()}`
      }
      if (entry?.kind === 'message' && entry.role === 'assistant' && entry.text.trim()) {
        const trimmed = entry.text.trim()
        if (trimmed.length <= 2400) {
          return trimmed
        }
        // Keep both executive summary (head) and closing asks/challenges (tail) so long replies never hide confirmation gates.
        return `${trimmed.slice(0, 800)}\n...\n${trimmed.slice(-1600)}`
      }
    }
    return null
  } catch {
    return null
  }
}
