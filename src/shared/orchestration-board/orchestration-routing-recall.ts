import type {
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem
} from './orchestration-board-types'
import {
  buildRoutingProfile,
  extractEntityAliases,
  inferDomainTags,
  normalizeRoutingCompact
} from './orchestration-routing-profile'

const MIKU_JUDGMENT_RE =
  /(miku\s*判断|让\s*miku|交给.*某一个任务|归到哪个|属于哪个任务|帮我分到|归入哪个)/i

/** Detect explicit user reference like `#29 ...` or `任务29 ...` for 0ms direct append. */
export function detectExplicitSubtaskRef(
  text: string,
  state: OrchestrationBoardState
): SubtaskItem | null {
  const match = text.trim().match(/^(?:归入|追问|继续|更新)?\s*(?:任务\s*)?#?(\d{1,5})\b/)
  if (!match) {
    return null
  }
  const rawPrefix = text.trim().slice(0, match[0].length)
  if (!rawPrefix.includes('#') && !rawPrefix.includes('任务')) {
    return null
  }
  const seq = Number.parseInt(match[1], 10)
  if (!Number.isFinite(seq)) {
    return null
  }
  return state.subtasks.find((sub) => sub.seq === seq) ?? null
}

export function hasMultiRequirementConflictOrMikuAsk(
  text: string,
  requirements: readonly RequirementItem[]
): boolean {
  if (MIKU_JUDGMENT_RE.test(text)) {
    return true
  }
  const compact = normalizeRoutingCompact(text)
  if (!compact) {
    return false
  }
  let hitCount = 0
  for (const req of requirements) {
    const labels = [req.name, req.branch ?? '', req.repoName ?? '']
      .map(normalizeRoutingCompact)
      .filter((label) => label.length >= 4)
    if (labels.some((label) => compact.includes(label))) {
      hitCount += 1
      if (hitCount >= 2) {
        return true
      }
    }
  }
  return false
}

export type RankedSubtaskCandidate = {
  subtask: SubtaskItem
  requirementId: string
  requirementName: string
  bigTaskId: string
  bigTaskTitle: string
  score: number
  matchedTags: string[]
}

export function recallTopRoutingCandidates(
  state: OrchestrationBoardState,
  input: { title: string; body: string; preferredRequirementId?: string | null; now?: number },
  limit = 10
): RankedSubtaskCandidate[] {
  const now = input.now ?? Date.now()
  const haystack = `${input.title}\n${input.body}`
  const compactHaystack = normalizeRoutingCompact(haystack)
  const queryTags = new Set(inferDomainTags(haystack).map((t) => t.toLowerCase()))
  const queryAliases = new Set(extractEntityAliases(haystack).map((t) => t.toLowerCase()))
  const reqById = new Map(state.requirements.map((r) => [r.id, r]))
  const btById = new Map(state.bigTasks.map((b) => [b.id, b]))

  const scored: RankedSubtaskCandidate[] = []
  for (const sub of state.subtasks) {
    if (sub.status === 'done' || sub.ephemeral) {
      continue
    }
    const req = reqById.get(sub.requirementId)
    const bt = btById.get(sub.bigTaskId)
    if (!req || !bt) {
      continue
    }
    const profile =
      sub.routingProfile ??
      buildRoutingProfile({ title: sub.title, notes: sub.notes, diffStat: sub.diffStat, now })
    let score = 0
    const matchedTags: string[] = []

    if (input.preferredRequirementId && sub.requirementId === input.preferredRequirementId) {
      score += 1.2
    }
    for (const tag of profile.domainTags) {
      const lower = tag.toLowerCase()
      if (queryTags.has(lower) || compactHaystack.includes(normalizeRoutingCompact(tag))) {
        score += 1.4
        matchedTags.push(tag)
      }
    }
    for (const alias of profile.entityAliases) {
      const lower = alias.toLowerCase()
      if (queryAliases.has(lower) || compactHaystack.includes(normalizeRoutingCompact(alias))) {
        score += 1.8
        matchedTags.push(alias)
      }
    }
    for (const neg of profile.negativeTags) {
      const compactNeg = normalizeRoutingCompact(neg)
      if (compactNeg.length >= 2 && compactHaystack.includes(compactNeg)) {
        score -= 3.5
      }
    }
    if (now - sub.updatedAt <= 15 * 60 * 1000 && sub.runs.length > 0) {
      score += 0.45
    }
    scored.push({
      subtask: sub,
      requirementId: req.id,
      requirementName: req.name,
      bigTaskId: bt.id,
      bigTaskTitle: bt.title,
      score,
      matchedTags: Array.from(new Set(matchedTags)).slice(0, 6)
    })
  }

  return scored
    .sort((a, b) => b.score - a.score || b.subtask.updatedAt - a.subtask.updatedAt)
    .slice(0, limit)
}
