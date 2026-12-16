import type {
  MergeSuggestionItem,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  computeMergeAdvisorFingerprint,
  detectHeuristicMergeCandidates
} from '../../shared/orchestration-board/orchestration-merge-advisor'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import {
  applyMergeReviewDecisions,
  MAX_MERGE_SUGGESTIONS,
  parseMergeReviewDecisions,
  reviewCandidatesWithLlm,
  toMergeSuggestionItem
} from './orchestration-board-merge-advisor-llm'
import { orchestrationBoardStore } from './orchestration-board-store'

export { applyMergeReviewDecisions, parseMergeReviewDecisions }

const PATROL_INITIAL_DELAY_MS = 90_000
const PATROL_INTERVAL_MS = 20 * 60_000
const FALLBACK_HEURISTIC_SCORE_FLOOR = 2.8

export type MergeAdvisorScanResult = {
  ran: boolean
  skippedReason?: 'unchanged' | 'no_candidates' | 'busy'
  suggestionCount: number
  mode: 'heuristic' | 'llm' | 'none'
  state: OrchestrationBoardState
}

let patrolInstalled = false
let inFlightScan: Promise<MergeAdvisorScanResult> | null = null

export async function runMergeAdvisorScan(options?: {
  force?: boolean
}): Promise<MergeAdvisorScanResult> {
  if (inFlightScan) {
    return inFlightScan
  }
  inFlightScan = (async () => {
    const state = await orchestrationBoardStore.getState()
    const fingerprint = computeMergeAdvisorFingerprint(state)
    if (!options?.force && state.mergeAdvisor?.lastBoardFingerprint === fingerprint) {
      return {
        ran: false,
        skippedReason: 'unchanged' as const,
        suggestionCount: state.mergeAdvisor.suggestions.length,
        mode: 'none' as const,
        state
      }
    }
    const now = Date.now()
    const candidates = detectHeuristicMergeCandidates(state, now)
    let suggestions: MergeSuggestionItem[] = []
    let mode: 'heuristic' | 'llm' | 'none' = 'none'
    if (candidates.length > 0) {
      const llmReviewed = await reviewCandidatesWithLlm(state, candidates, now)
      if (llmReviewed !== null) {
        suggestions = llmReviewed
        mode = 'llm'
      } else {
        suggestions = candidates
          .filter((cand) => cand.score >= FALLBACK_HEURISTIC_SCORE_FLOOR)
          .slice(0, MAX_MERGE_SUGGESTIONS)
          .map((cand, idx) => toMergeSuggestionItem(cand, idx, now))
        mode = suggestions.length > 0 ? 'heuristic' : 'none'
      }
    }
    const next = await orchestrationBoardStore.mutate((prev) => {
      const dismissed = new Set(prev.mergeAdvisor?.dismissedPairKeys ?? [])
      const filtered = suggestions.filter((item) => !dismissed.has(item.pairKey))
      return {
        ...prev,
        mergeAdvisor: {
          lastScannedAt: now,
          lastBoardFingerprint: fingerprint,
          suggestions: filtered,
          dismissedPairKeys: prev.mergeAdvisor?.dismissedPairKeys ?? []
        }
      }
    })
    return {
      ran: true,
      ...(candidates.length === 0 ? { skippedReason: 'no_candidates' as const } : {}),
      suggestionCount: next.mergeAdvisor?.suggestions.length ?? 0,
      mode,
      state: next
    }
  })().finally(() => {
    inFlightScan = null
  })
  return inFlightScan
}

export function installMergeAdvisorPatrol(): void {
  if (patrolInstalled || process.env.VITEST || isBackgroundLaunch()) {
    return
  }
  patrolInstalled = true
  const kick = () => {
    void runMergeAdvisorScan({ force: false }).catch(() => undefined)
  }
  const initialTimer = setTimeout(kick, PATROL_INITIAL_DELAY_MS)
  initialTimer.unref?.()
  const intervalTimer = setInterval(kick, PATROL_INTERVAL_MS)
  intervalTimer.unref?.()
}
