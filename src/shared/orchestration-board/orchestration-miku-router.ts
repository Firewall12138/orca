import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem,
  StagingCard,
  StagingSuggestion
} from './orchestration-board-types'

function normalizeCompact(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
    .trim()
}

function extractTokens(raw: string): string[] {
  const seen = new Set<string>()
  const tokens = raw
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((token) => token.length >= 2)
  const unique: string[] = []
  for (const token of tokens) {
    if (!seen.has(token)) {
      seen.add(token)
      unique.push(token)
    }
  }
  return unique
}

function pathTail(worktreePath: string | null): string {
  if (!worktreePath) {
    return ''
  }
  const cleaned = worktreePath.replace(/[\\/]+$/, '')
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned
}

export function suggestRequirementForText(
  card: Pick<StagingCard, 'title' | 'body'>,
  requirements: readonly RequirementItem[]
): StagingSuggestion | null {
  const haystack = `${card.title} ${card.body}`.toLowerCase()
  const compactHaystack = normalizeCompact(haystack)
  if (!compactHaystack || requirements.length === 0) {
    return null
  }

  const repoCounts = new Map<string, number>()
  for (const req of requirements) {
    const key = (req.repoName ?? '').trim().toLowerCase()
    if (key) {
      repoCounts.set(key, (repoCounts.get(key) ?? 0) + 1)
    }
  }

  let best: { req: RequirementItem; score: number; matched: string } | null = null
  for (const req of requirements) {
    const primaryLabels = [req.name, req.branch ?? '', pathTail(req.worktreePath)].filter(Boolean)
    let score = 0
    let matched = ''

    for (const label of primaryLabels) {
      const compactLabel = normalizeCompact(label)
      if (compactLabel.length >= 3 && compactHaystack.includes(compactLabel)) {
        const boost = compactLabel.length >= 6 ? 0.95 : 0.85
        if (boost > score) {
          score = boost
          matched = label
        }
      }
    }

    const primaryTokens = extractTokens(primaryLabels.join(' '))
    let tokenHits = 0
    let tokenScore = 0
    let firstToken = ''
    for (const token of primaryTokens) {
      if (haystack.includes(token)) {
        tokenHits += 1
        tokenScore += token.length >= 4 ? 0.45 : 0.25
        if (!firstToken) {
          firstToken = token
        }
      }
    }
    if (primaryTokens.length > 0 && tokenHits === primaryTokens.length) {
      tokenScore = Math.max(tokenScore, 0.9)
    }
    if (tokenScore > score) {
      score = tokenScore
      matched = firstToken
    }

    // Shared repo names (e.g. multiple worktrees of one repo) must not beat specific branch/name matches.
    const repoKey = (req.repoName ?? '').trim().toLowerCase()
    if (repoKey && (repoCounts.get(repoKey) ?? 0) === 1) {
      const compactRepo = normalizeCompact(repoKey)
      if (compactRepo.length >= 3 && compactHaystack.includes(compactRepo)) {
        const repoScore = 0.7
        if (repoScore > score) {
          score = repoScore
          matched = req.repoName ?? repoKey
        }
      }
    }

    if (score >= 0.45 && (!best || score > best.score)) {
      best = { req, score: Math.min(0.98, score), matched }
    }
  }

  if (!best) {
    return null
  }
  return {
    requirementId: best.req.id,
    requirementName: best.req.name,
    confidence: best.score,
    reason: `命中需求「${best.req.name}」（关键词：${best.matched}）`
  }
}

export type MikuDispatchResolution = {
  requirement: RequirementItem
  bigTask: BigTaskItem | null
  confidence: number
  reason: string
}

function pickBestBigTaskForRequirement(
  bigTasks: readonly BigTaskItem[],
  requirementId: string,
  haystack: string,
  compactHaystack: string
): BigTaskItem | null {
  const candidates = bigTasks
    .filter((bt) => bt.requirementId === requirementId)
    .sort((a, b) => a.order - b.order)
  if (candidates.length <= 1) {
    return candidates[0] ?? null
  }
  let best: { bt: BigTaskItem; score: number } | null = null
  for (const bt of candidates) {
    let score = 0
    const compactTitle = normalizeCompact(bt.title)
    if (compactTitle.length >= 2 && compactHaystack.includes(compactTitle)) {
      score += 0.9
    }
    const tokens = extractTokens([bt.title, ...bt.pinnedFacts].join(' '))
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += token.length >= 4 ? 0.35 : 0.2
      }
    }
    if (!best || score > best.score) {
      best = { bt, score }
    }
  }
  return best && best.score > 0 ? best.bt : (candidates[0] ?? null)
}

/** Resolve Miku's target requirement + bigTask strictly by explicit assignment or content match; never blindly dump into activeRequirement. */
export function resolveMikuDispatchTarget(
  state: OrchestrationBoardState,
  input: {
    title?: string
    body: string
    preferredRequirementId?: string | null
  }
): MikuDispatchResolution | null {
  const title =
    input.title?.trim() || (input.body.split('\n').find((line) => line.trim()) ?? '').trim()
  const haystack = `${title} ${input.body}`.toLowerCase()
  const compactHaystack = normalizeCompact(haystack)

  let requirement: RequirementItem | undefined
  let confidence = 0
  let reason = ''

  if (input.preferredRequirementId) {
    requirement = state.requirements.find((r) => r.id === input.preferredRequirementId)
    if (requirement) {
      confidence = 1
      reason = `使用已指定需求「${requirement.name}」`
    }
  }
  if (!requirement) {
    const suggestion = suggestRequirementForText({ title, body: input.body }, state.requirements)
    if (!suggestion) {
      return null
    }
    requirement = state.requirements.find((r) => r.id === suggestion.requirementId)
    if (!requirement) {
      return null
    }
    confidence = suggestion.confidence
    reason = suggestion.reason
  }

  const bigTask = pickBestBigTaskForRequirement(
    state.bigTasks,
    requirement.id,
    haystack,
    compactHaystack
  )
  return { requirement, bigTask, confidence, reason }
}
