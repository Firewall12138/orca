import type { MergeSuggestionKind, OrchestrationBoardState } from './orchestration-board-types'
import { buildRoutingProfile, extractEntityAliases } from './orchestration-routing-profile'

export function makeMergePairKey(kind: MergeSuggestionKind, idA: string, idB: string): string {
  return idA < idB ? `${kind}:${idA}:${idB}` : `${kind}:${idB}:${idA}`
}

export function computeMergeAdvisorFingerprint(state: OrchestrationBoardState): string {
  const openSubs = state.subtasks
    .filter((sub) => sub.status !== 'done' && !sub.ephemeral)
    .map((sub) => `${sub.id}:${sub.bigTaskId}:${sub.status}:${sub.title}:${sub.diffStat ?? ''}`)
    .sort()
  const bts = state.bigTasks.map((bt) => `${bt.id}:${bt.requirementId}:${bt.title}`).sort()
  return `${bts.join('|')}##${openSubs.join('|')}`
}

export function pruneStaleMergeSuggestions(
  state: OrchestrationBoardState
): OrchestrationBoardState {
  const advisor = state.mergeAdvisor
  if (!advisor || advisor.suggestions.length === 0) {
    return state
  }
  const dismissed = new Set(advisor.dismissedPairKeys)
  const openSubIds = new Set(state.subtasks.filter((s) => s.status !== 'done').map((s) => s.id))
  const btIds = new Set(state.bigTasks.map((b) => b.id))
  const kept = advisor.suggestions.filter((item) => {
    if (dismissed.has(item.pairKey)) {
      return false
    }
    return item.kind === 'subtask_merge'
      ? openSubIds.has(item.sourceId) && openSubIds.has(item.targetId)
      : btIds.has(item.sourceId) && btIds.has(item.targetId)
  })
  if (kept.length === advisor.suggestions.length) {
    return state
  }
  return { ...state, mergeAdvisor: { ...advisor, suggestions: kept } }
}

export function dismissMergeSuggestionInState(
  state: OrchestrationBoardState,
  pairKey: string,
  now = Date.now()
): OrchestrationBoardState {
  const advisor = state.mergeAdvisor ?? {
    lastScannedAt: null,
    lastBoardFingerprint: null,
    suggestions: [],
    dismissedPairKeys: []
  }
  const item = advisor.suggestions.find((s) => s.pairKey === pairKey)
  const nextDismissed = Array.from(new Set([...advisor.dismissedPairKeys, pairKey])).slice(-200)
  let nextSubtasks = state.subtasks
  if (item?.kind === 'subtask_merge') {
    const subA = state.subtasks.find((s) => s.id === item.sourceId)
    const subB = state.subtasks.find((s) => s.id === item.targetId)
    if (subA && subB) {
      const termsA = extractEntityAliases(subA.title).filter((t) => t.length >= 2)
      const termsB = extractEntityAliases(subB.title).filter((t) => t.length >= 2)
      const setA = new Set(termsA.map((t) => t.toLowerCase()))
      const setB = new Set(termsB.map((t) => t.toLowerCase()))
      const onlyA = termsA.filter((t) => !setB.has(t.toLowerCase())).slice(0, 3)
      const onlyB = termsB.filter((t) => !setA.has(t.toLowerCase())).slice(0, 3)
      nextSubtasks = state.subtasks.map((sub) => {
        const addNeg = sub.id === subA.id ? onlyB : sub.id === subB.id ? onlyA : []
        if (addNeg.length === 0) {
          return sub
        }
        const base =
          sub.routingProfile ??
          buildRoutingProfile({ title: sub.title, notes: sub.notes, diffStat: sub.diffStat, now })
        const negativeTags = Array.from(new Set([...base.negativeTags, ...addNeg])).slice(0, 12)
        return { ...sub, routingProfile: { ...base, negativeTags, updatedAt: now } }
      })
    }
  }
  return {
    ...state,
    subtasks: nextSubtasks,
    mergeAdvisor: {
      ...advisor,
      suggestions: advisor.suggestions.filter((s) => s.pairKey !== pairKey),
      dismissedPairKeys: nextDismissed
    }
  }
}
