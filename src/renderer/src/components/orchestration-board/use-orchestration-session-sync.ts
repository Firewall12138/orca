import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useBoardLiveStatus, useLaunchDeadline } from './use-board-live-status'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  extractSessionIdFromCard,
  matchLiveCardForSession,
  reconcileSubtasksWithLiveSessions
} from '../../../../shared/orchestration-board/orchestration-session-projection'
import { classifySettledTurnOutcome } from '../../../../shared/orchestration-board/orchestration-turn-outcome'
import { boardPreview } from '../../../../shared/orchestration-board/orchestration-instructions'
import { boardActivities } from './orchestration-board-display'
import type { BoardActionContext } from './orchestration-board-actions'
import { dispatchPromptForRunningSubtask } from './orchestration-board-dispatch-actions'
import { syncWorkspacesIntoRequirements } from './orchestration-board-workspace-sync'

export function useOrchestrationSessionSync(args: {
  loaded: boolean
  snapshot: DashboardSnapshot
  excludedBotWorktreeIds: ReadonlySet<string>
  stateRef: MutableRefObject<OrchestrationBoardState>
  state: OrchestrationBoardState
  actionCtx: BoardActionContext
  dispatchedRunIdsRef: MutableRefObject<Set<string>>
}): ReadonlyMap<string, string> {
  const {
    loaded,
    snapshot,
    excludedBotWorktreeIds,
    stateRef,
    state,
    actionCtx,
    dispatchedRunIdsRef
  } = args
  const observedWorkingRunIdsRef = useRef<Set<string>>(new Set())
  const seenLiveRunIdsRef = useRef<Set<string>>(new Set())
  const fullReplyCacheRef = useRef<Map<string, string>>(new Map())
  const auditedReviewRunIdsRef = useRef<Set<string>>(new Set())
  const [reconciling, setReconciling] = useState(false)
  const clock = useLaunchDeadline(state.subtasks)
  const agentStatusByPaneKey = useBoardLiveStatus(state, snapshot.cards)
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)

  useEffect(() => {
    const unsubscribeLaunch = window.api.orchestrationBoard.onLaunchSubtaskRequested(
      ({ subtaskId }) => {
        void window.api.orchestrationBoard.getState().then((latest) => {
          actionCtx.applyLocalState(latest)
          void dispatchPromptForRunningSubtask(actionCtx, subtaskId, {
            dispatchedRunIds: dispatchedRunIdsRef.current
          })
        })
      }
    )
    return () => unsubscribeLaunch()
  }, [actionCtx, dispatchedRunIdsRef])

  useEffect(() => {
    if (!loaded) {
      return
    }
    void actionCtx
      .mutate((prev) =>
        syncWorkspacesIntoRequirements(prev, snapshot, excludedBotWorktreeIds, worktreesByRepo)
      )
      .catch(() => undefined)
  }, [actionCtx, excludedBotWorktreeIds, loaded, snapshot, worktreesByRepo])

  useEffect(() => {
    if (!loaded || reconciling) {
      return
    }
    const enrichedCards = snapshot.cards.map((card) => {
      const liveEntry = agentStatusByPaneKey.get(card.paneKey)
      const sid = extractSessionIdFromCard(card)
      const cacheKey = sid ? `${sid}:${card.finishedAt ?? card.stateChangedAt}` : null
      const fullReply = cacheKey ? fullReplyCacheRef.current.get(cacheKey) : undefined
      return {
        ...card,
        agentType: liveEntry?.agentType ?? card.agentType,
        model: liveEntry?.model,
        lastAgentMessage: fullReply ?? liveEntry?.lastAssistantMessage ?? card.lastAgentMessage,
        verdict: card.verdict
      }
    })

    // Fetch untruncated tail replies for newly settled running/reviewing tasks so 200-char status previews never hide closing asks.
    const pendingFetches: {
      subId: string
      runId: string
      sessionId: string
      cacheKey: string
      card: (typeof enrichedCards)[number]
      isReviewAudit: boolean
    }[] = []
    for (const sub of stateRef.current.subtasks) {
      if (sub.status !== 'running' && sub.status !== 'reviewing') {
        continue
      }
      const bt = stateRef.current.bigTasks.find((b) => b.id === sub.bigTaskId)
      const slot = bt?.slots.find((s) => s.id === sub.slotId)
      const activeRun = sub.runs.find((r) => r.id === sub.activeRunId) ?? sub.runs.at(-1)
      const sid = activeRun?.sessionId ?? slot?.sessionId ?? null
      const tabId = activeRun?.tabId ?? slot?.tabId ?? null
      if (!sid || !activeRun) {
        continue
      }
      const worktreeId = stateRef.current.requirements.find(
        (req) => req.id === sub.requirementId
      )?.worktreeId
      const card = matchLiveCardForSession(enrichedCards, { sessionId: sid, tabId, worktreeId })
      if (!card || (card.dotState !== 'done' && card.dotState !== 'idle')) {
        continue
      }
      if (
        activeRun.awaitingDispatch ||
        (card.finishedAt !== null && card.finishedAt < activeRun.startedAt)
      ) {
        continue
      }
      const cacheKey = `${sid}:${card.finishedAt ?? card.stateChangedAt}`
      if (sub.status === 'running' && !fullReplyCacheRef.current.has(cacheKey)) {
        pendingFetches.push({
          subId: sub.id,
          runId: activeRun.id,
          sessionId: sid,
          cacheKey,
          card,
          isReviewAudit: false
        })
      } else if (
        sub.status === 'reviewing' &&
        !auditedReviewRunIdsRef.current.has(`${activeRun.id}:${card.finishedAt ?? 0}`)
      ) {
        pendingFetches.push({
          subId: sub.id,
          runId: activeRun.id,
          sessionId: sid,
          cacheKey,
          card,
          isReviewAudit: true
        })
      }
    }

    if (pendingFetches.length > 0) {
      setReconciling(true)
      void Promise.all(
        pendingFetches.map(async (item) => {
          const reply =
            fullReplyCacheRef.current.get(item.cacheKey) ??
            (await window.api.orchestrationBoard
              .readSessionLastReply(item.sessionId)
              .catch(() => null))
          if (reply !== null) {
            fullReplyCacheRef.current.set(item.cacheKey, reply)
          } else {
            fullReplyCacheRef.current.set(item.cacheKey, item.card.lastAgentMessage ?? '')
          }
          if (item.isReviewAudit) {
            auditedReviewRunIdsRef.current.add(`${item.runId}:${item.card.finishedAt ?? 0}`)
          }
          return { item, reply }
        })
      )
        .then(async (results) => {
          // Self-heal already-reviewing tasks whose untruncated tail reply asks for confirmation.
          const reviewDemotions = new Map<
            string,
            { status: 'awaiting_reply' | 'blocked'; prompt: string }
          >()
          for (const { item, reply } of results) {
            if (!item.isReviewAudit) {
              continue
            }
            const outcome = classifySettledTurnOutcome({
              dotState: item.card.dotState,
              finishedAt: item.card.finishedAt,
              verdict: item.card.verdict,
              lastAgentMessage: reply ?? item.card.lastAgentMessage
            })
            if (outcome.kind === 'needs_attention') {
              reviewDemotions.set(item.subId, { status: outcome.status, prompt: outcome.prompt })
            }
          }
          // Any reviewing task that still carries an unanswered question belongs in awaiting_reply.
          for (const sub of stateRef.current.subtasks) {
            if (
              sub.status === 'reviewing' &&
              sub.question?.prompt &&
              !reviewDemotions.has(sub.id)
            ) {
              reviewDemotions.set(sub.id, {
                status: 'awaiting_reply',
                prompt: sub.question.prompt
              })
            }
          }
          let baseState = stateRef.current
          if (reviewDemotions.size > 0) {
            const now = Date.now()
            baseState = {
              ...baseState,
              subtasks: baseState.subtasks.map((sub) => {
                const patch = reviewDemotions.get(sub.id)
                return patch && sub.status === 'reviewing'
                  ? {
                      ...sub,
                      status: patch.status,
                      question: { kind: 'clarify' as const, prompt: boardPreview(patch.prompt) },
                      updatedAt: now
                    }
                  : sub
              })
            }
          }
          if (reviewDemotions.size > 0 && stateRef.current === state) {
            await actionCtx.commit(baseState)
          }
        })
        .catch(() => undefined)
        .finally(() => setReconciling(false))
      return
    }
    const projection = reconcileSubtasksWithLiveSessions(
      stateRef.current,
      enrichedCards,
      observedWorkingRunIdsRef.current,
      { seenLiveRunIds: seenLiveRunIdsRef.current }
    )
    for (const runId of projection.newlyWorkingRunIds) {
      observedWorkingRunIdsRef.current.add(runId)
    }
    for (const runId of projection.newlySeenLiveRunIds) {
      seenLiveRunIdsRef.current.add(runId)
    }
    if (!projection.changed) {
      return
    }
    setReconciling(true)
    void actionCtx
      .commit(projection.state)
      .then(() => {
        for (const promotedId of projection.promotedSubtaskIds) {
          const promoted = projection.state.subtasks.find((s) => s.id === promotedId)
          if (
            !promoted ||
            !stateRef.current.subtasks.some(
              (s) => s.id === promotedId && s.activeRunId === promoted.activeRunId
            )
          ) {
            continue
          }
          void dispatchPromptForRunningSubtask(actionCtx, promotedId, {
            dispatchedRunIds: dispatchedRunIdsRef.current
          })
            .then((mode) => {
              if (mode !== 'skipped' && mode !== 'failed') {
                toast.success(
                  `#${promoted.seq} 已${mode === 'reused' ? '向原会话投递' : '投递'}下一轮`
                )
              }
            })
            .catch(() => toast.error(`#${promoted.seq} 接力投递未确认，请核对原会话`))
        }
      })
      .catch(() => undefined)
      .finally(() => setReconciling(false))
  }, [
    actionCtx,
    agentStatusByPaneKey,
    dispatchedRunIdsRef,
    loaded,
    snapshot.cards,
    stateRef,
    state,
    reconciling,
    clock
  ])

  return useMemo(
    () => boardActivities(state, snapshot.cards, agentStatusByPaneKey),
    [agentStatusByPaneKey, snapshot.cards, state]
  )
}
