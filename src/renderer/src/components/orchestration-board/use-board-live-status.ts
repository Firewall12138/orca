import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store/index'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  collectBoundSessionIdentities,
  extractSessionIdFromCard
} from '../../../../shared/orchestration-board/orchestration-session-identity'
import { DEFAULT_MISSING_SESSION_GRACE_MS } from '../../../../shared/orchestration-board/orchestration-session-projection'

export function useBoardLiveStatus(
  state: OrchestrationBoardState,
  cards: DashboardSnapshot['cards']
) {
  const panes = useMemo(() => {
    const bound = collectBoundSessionIdentities(state)
    return cards
      .filter(
        (card) =>
          bound.tabIds.has(card.tabId) || bound.sessionIds.has(extractSessionIdFromCard(card) ?? '')
      )
      .map((card) => card.paneKey)
  }, [cards, state])
  return useAppStore(
    useShallow(
      (store) =>
        new Map(
          panes.flatMap((key) => {
            const entry = store.agentStatusByPaneKey.get(key)
            return entry ? [[key, entry] as const] : []
          })
        )
    )
  )
}

export function useLaunchDeadline(subtasks: OrchestrationBoardState['subtasks']) {
  const [clock, setClock] = useState(0)
  useEffect(() => {
    let next = Infinity
    for (const sub of subtasks) {
      const run = sub.runs.find((item) => item.id === sub.activeRunId)
      if (
        sub.status === 'running' &&
        run &&
        (run.awaitingDispatch || (!run.sessionId && !run.tabId))
      ) {
        const due = run.startedAt + DEFAULT_MISSING_SESSION_GRACE_MS
        if (due > clock) {
          next = Math.min(next, due)
        }
      }
    }
    if (!Number.isFinite(next)) {
      return
    }
    const timer = setTimeout(() => setClock(Date.now()), Math.max(1, next - Date.now()))
    return () => clearTimeout(timer)
  }, [subtasks, clock])
  return clock
}
