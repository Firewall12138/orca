import type { OrchestrationBoardState, SubtaskStatus } from './orchestration-board-types'
import {
  matchLiveCardForSession,
  repairSessionTab,
  syncSubtaskEngineFromLiveCard,
  type LiveSessionProjectionCard
} from './orchestration-session-identity'
export {
  collectBoundSessionIdentities,
  extractSessionIdFromCard,
  isDashboardCardBoundToBoard,
  matchLiveCardForSession,
  type LiveSessionProjectionCard
} from './orchestration-session-identity'
import {
  buildSessionOwnerMap,
  healDuplicateRunningSessionOwners,
  healGhostRunningSubtasks,
  healOrphanedBusySlots,
  isActiveBoardStatus,
  latestSessionIdentity,
  reactivateSubtaskFromLiveSession,
  releaseSlotForReview
} from './orchestration-session-ownership'
import {
  promoteChainedChildAfterParent,
  promoteWaitingHeadIfSlotIdle
} from './orchestration-board-transitions'
import { classifySettledTurnOutcome, releaseSlotForAttention } from './orchestration-turn-outcome'
import { advanceInstruction, boardPreview } from './orchestration-instructions'
import { linkLegacyQueue } from './orchestration-subtask-chain'

export type SessionProjectionOptions = {
  seenLiveRunIds?: ReadonlySet<string>
  missingGraceMs?: number
  now?: number
}

export const DEFAULT_MISSING_SESSION_GRACE_MS = 20_000

export type SessionProjectionResult = {
  state: OrchestrationBoardState
  promotedSubtaskIds: string[]
  newlyWorkingRunIds: string[]
  newlySeenLiveRunIds: string[]
  changed: boolean
}

/** Project live Orca agent session states onto board subtasks and auto-promote queued tasks when turns settle. */
export function reconcileSubtasksWithLiveSessions(
  state: OrchestrationBoardState,
  liveCards: readonly LiveSessionProjectionCard[],
  observedWorkingRunIds: ReadonlySet<string>,
  nowOrOptions: number | SessionProjectionOptions = Date.now()
): SessionProjectionResult {
  const opts: SessionProjectionOptions =
    typeof nowOrOptions === 'number' ? { now: nowOrOptions } : nowOrOptions
  const now = opts.now ?? Date.now()
  const seenLiveRunIds = opts.seenLiveRunIds
  const missingGraceMs = opts.missingGraceMs ?? DEFAULT_MISSING_SESSION_GRACE_MS
  let next = healDuplicateRunningSessionOwners(
    healGhostRunningSubtasks(healOrphanedBusySlots(state, now), now, missingGraceMs),
    now
  )
  const linked = linkLegacyQueue(next.subtasks, next.bigTasks)
  if (linked) {
    next = { ...next, subtasks: linked }
  }
  let changed = next !== state
  const promotedSubtaskIds: string[] = []
  const newlyWorkingRunIds: string[] = []
  const newlySeenLiveRunIds: string[] = []
  const autoAdvance = state.autoAdvanceQueue !== false

  // Phase 1: Re-activate settled (`reviewing`/`done`) session owners when user resumes chatting in native session.
  if (liveCards.length > 0) {
    const ownerBySession = buildSessionOwnerMap(next)
    for (const [sessionId, ownerSubId] of ownerBySession.entries()) {
      const sub = next.subtasks.find((item) => item.id === ownerSubId)
      if (!sub || isActiveBoardStatus(sub.status)) {
        continue
      }
      const { tabId } = latestSessionIdentity(sub, next.bigTasks)
      const worktreeId = next.requirements.find((req) => req.id === sub.requirementId)?.worktreeId
      const card = matchLiveCardForSession(liveCards, { sessionId, tabId, worktreeId })
      if (!card) {
        continue
      }
      const syncedOwner = syncSubtaskEngineFromLiveCard(next, sub, card, now)
      if (syncedOwner !== next) {
        next = syncedOwner
        changed = true
      }
      const latestSub = next.subtasks.find((item) => item.id === ownerSubId) ?? sub
      const working = card.dotState === 'working'
      if (
        working ||
        card.bucket === 'attention' ||
        card.dotState === 'waiting' ||
        card.dotState === 'blocked'
      ) {
        const targetStatus: SubtaskStatus = working
          ? 'running'
          : card.dotState === 'blocked'
            ? 'blocked'
            : 'awaiting_reply'
        const nextQuestion = card.askSummary?.trim()
          ? { kind: 'clarify' as const, prompt: boardPreview(card.askSummary) }
          : sub.question
        const reactivated = reactivateSubtaskFromLiveSession(
          next,
          latestSub,
          sessionId,
          card.tabId,
          targetStatus,
          working ? null : nextQuestion,
          now
        )
        next = reactivated.state
        if (working) {
          newlyWorkingRunIds.push(reactivated.newRunId)
        }
        newlySeenLiveRunIds.push(reactivated.newRunId)
        changed = true
      }
    }
  }

  // Phase 2: Reconcile active (`running`/`awaiting_reply`/`blocked`) subtasks against live session cards.
  const phase2OwnerBySession = buildSessionOwnerMap(next)
  const candidateIds = next.subtasks
    .filter((sub) => isActiveBoardStatus(sub.status))
    .map((sub) => sub.id)
  if (liveCards.length === 0 && !seenLiveRunIds) {
    return { state: next, promotedSubtaskIds, newlyWorkingRunIds, newlySeenLiveRunIds, changed }
  }

  for (const subId of candidateIds) {
    const sub = next.subtasks.find((item) => item.id === subId)
    if (!sub) {
      continue
    }
    const bigTask = next.bigTasks.find((bt) => bt.id === sub.bigTaskId)
    if (!bigTask) {
      continue
    }
    const slot = bigTask.slots.find((s) => s.id === sub.slotId) ?? null
    const activeRun = sub.runs.find((r) => r.id === sub.activeRunId) ?? sub.runs.at(-1) ?? null
    if (activeRun?.awaitingDispatch) {
      continue
    }
    const sessionId = activeRun?.sessionId ?? slot?.sessionId ?? null
    const tabId = activeRun?.tabId ?? slot?.tabId ?? null
    if ((!sessionId && !tabId) || (sessionId && phase2OwnerBySession.get(sessionId) !== sub.id)) {
      continue
    }
    const worktreeId = next.requirements.find((req) => req.id === sub.requirementId)?.worktreeId
    const card = matchLiveCardForSession(liveCards, { sessionId, tabId, worktreeId })
    if (!card) {
      const runStartedAt = activeRun?.startedAt ?? sub.updatedAt
      const wasSeenLive = Boolean(activeRun && seenLiveRunIds?.has(activeRun.id))
      const disappearedAfterGrace =
        Boolean(seenLiveRunIds) && liveCards.length > 0 && now - runStartedAt >= missingGraceMs
      if (sub.status === 'running') {
        if (wasSeenLive || disappearedAfterGrace) {
          // Never falsely mark an unstarted/closed-session run as `reviewing` (待验收).
          next = releaseSlotForAttention(
            next,
            sub,
            slot,
            null,
            'blocked',
            '会话未成功启动或原绑定会话已关闭（已自动清理失效槽位，点击「启动执行」将新开对话）',
            now
          )
          if (slot) {
            next = repairSessionTab(next, sub, null)
          }
          changed = true
        }
      }
      continue
    }
    if (activeRun && seenLiveRunIds && !seenLiveRunIds.has(activeRun.id)) {
      newlySeenLiveRunIds.push(activeRun.id)
    }
    const syncedActive = syncSubtaskEngineFromLiveCard(next, sub, card, now)
    if (syncedActive !== next) {
      next = syncedActive
      changed = true
    }

    // Repair stale legacy `agent-session:` tabIds to match the live dashboard card tabId.
    if (
      card.tabId &&
      ((slot && slot.tabId !== card.tabId) || (activeRun && activeRun.tabId !== card.tabId))
    ) {
      next = repairSessionTab(next, sub, card.tabId)
      changed = true
    }

    if (card.dotState === 'working') {
      if (activeRun?.endedAt && sub.status !== 'running') {
        const resumed = reactivateSubtaskFromLiveSession(
          next,
          sub,
          sessionId,
          card.tabId,
          'running',
          null,
          now
        )
        next = resumed.state
        newlyWorkingRunIds.push(resumed.newRunId)
        newlySeenLiveRunIds.push(resumed.newRunId)
        changed = true
        continue
      }
      if (activeRun && !observedWorkingRunIds.has(activeRun.id)) {
        newlyWorkingRunIds.push(activeRun.id)
      }
      if (sub.status !== 'running' || sub.question !== null) {
        next = {
          ...next,
          subtasks: next.subtasks.map((item) =>
            item.id === sub.id
              ? { ...item, status: 'running' as SubtaskStatus, question: null, updatedAt: now }
              : item
          )
        }
        changed = true
      }
      continue
    }

    if (card.bucket === 'attention' || card.dotState === 'waiting' || card.dotState === 'blocked') {
      const targetStatus: SubtaskStatus = card.dotState === 'blocked' ? 'blocked' : 'awaiting_reply'
      const nextPrompt = boardPreview(card.askSummary?.trim() || sub.question?.prompt || '')
      const nextQuestion = nextPrompt
        ? { kind: 'clarify' as const, prompt: nextPrompt }
        : sub.question
      if (sub.status !== targetStatus || sub.question?.prompt !== nextQuestion?.prompt) {
        next = {
          ...next,
          subtasks: next.subtasks.map((item) =>
            item.id === sub.id
              ? { ...item, status: targetStatus, question: nextQuestion, updatedAt: now }
              : item
          )
        }
        changed = true
      }
      continue
    }

    if (sub.status === 'running' && (card.dotState === 'done' || card.dotState === 'idle')) {
      const runStartedAt = activeRun?.startedAt ?? sub.updatedAt
      const observedWorking = Boolean(activeRun && observedWorkingRunIds.has(activeRun.id))
      const finishedAfterStart = card.finishedAt !== null && card.finishedAt >= runStartedAt
      if (
        (!observedWorking && !finishedAfterStart) ||
        (activeRun?.instruction && card.finishedAt !== null && card.finishedAt < runStartedAt)
      ) {
        continue
      }
      const latestSub = next.subtasks.find((item) => item.id === sub.id) ?? sub
      const outcome = classifySettledTurnOutcome({
        dotState: card.dotState,
        finishedAt: card.finishedAt,
        verdict: card.verdict,
        lastAgentMessage: card.lastAgentMessage
      })
      if (
        outcome.kind === 'needs_attention' ||
        ((latestSub.pendingInstructions?.length || activeRun?.instruction) &&
          !card.lastAgentMessage?.trim())
      ) {
        next = releaseSlotForAttention(
          next,
          latestSub,
          slot,
          card.tabId,
          outcome.kind === 'needs_attention' ? outcome.status : 'blocked',
          outcome.kind === 'needs_attention'
            ? boardPreview(outcome.prompt)
            : '未取得本轮交付内容，接力已暂停。',
          now
        )
      } else {
        next = releaseSlotForReview(next, latestSub, slot, card.tabId, now, card.lastAgentMessage)
        if (autoAdvance && !latestSub.externalWaitId && latestSub.pendingInstructions?.length) {
          const relay = advanceInstruction(next, sub.id, now)
          next = relay.state
          if (relay.promotedSubtaskId) {
            promotedSubtaskIds.push(relay.promotedSubtaskId)
          }
        } else if (autoAdvance && !latestSub.externalWaitId) {
          const chained = promoteChainedChildAfterParent(next, latestSub.id, now)
          const fallback =
            !chained.promotedSubtaskId && slot?.kind === 'persistent'
              ? promoteWaitingHeadIfSlotIdle(chained.state, bigTask.id, now)
              : chained
          next = fallback.state
          if (fallback.promotedSubtaskId) {
            promotedSubtaskIds.push(fallback.promotedSubtaskId)
          }
        }
      }
      changed = true
    }
  }

  return { state: next, promotedSubtaskIds, newlyWorkingRunIds, newlySeenLiveRunIds, changed }
}
