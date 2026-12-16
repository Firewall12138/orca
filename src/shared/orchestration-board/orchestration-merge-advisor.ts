import type {
  BigTaskItem,
  MergeSuggestionKind,
  OrchestrationBoardState,
  SubtaskItem
} from './orchestration-board-types'
import {
  buildRoutingProfile,
  inferDomainTags,
  normalizeRoutingCompact
} from './orchestration-routing-profile'
import {
  computeMergeAdvisorFingerprint,
  dismissMergeSuggestionInState,
  makeMergePairKey,
  pruneStaleMergeSuggestions
} from './orchestration-merge-advisor-state'

export {
  computeMergeAdvisorFingerprint,
  dismissMergeSuggestionInState,
  makeMergePairKey,
  pruneStaleMergeSuggestions
}

export type HeuristicMergeCandidate = {
  pairKey: string
  kind: MergeSuggestionKind
  requirementId: string
  requirementName: string
  sourceId: string
  sourceLabel: string
  targetId: string
  targetLabel: string
  score: number
  confidence: number
  reason: string
  sharedSignals: string[]
}

const STATUS_PRIORITY: Record<SubtaskItem['status'], number> = {
  running: 4,
  reviewing: 3,
  awaiting_reply: 2,
  blocked: 2,
  waiting: 1,
  done: 0
}

function extractDiffFiles(diffStat: string | null): Set<string> {
  return new Set(
    (diffStat ?? '')
      .split('\n')
      .map((line) => line.split('|')[0]?.trim() ?? '')
      .filter((file) => file.includes('/'))
  )
}

function bigramJaccard(textA: string, textB: string): number {
  const a = normalizeRoutingCompact(textA)
  const b = normalizeRoutingCompact(textB)
  if (a.length < 2 || b.length < 2) {
    return 0
  }
  const toSet = (s: string) =>
    new Set(Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)))
  const setA = toSet(a)
  const setB = toSet(b)
  const inter = [...setA].filter((gram) => setB.has(gram)).length
  return inter / (setA.size + setB.size - inter)
}

function intersectLower(a: readonly string[], b: readonly string[]): string[] {
  const setB = new Set(b.map((t) => t.toLowerCase()))
  return a.filter((t) => setB.has(t.toLowerCase()))
}

function pickSubtaskDirection(
  a: SubtaskItem,
  b: SubtaskItem
): { source: SubtaskItem; target: SubtaskItem } {
  const rankA = STATUS_PRIORITY[a.status] * 100 + a.runs.length * 10 - a.seq * 0.001
  const rankB = STATUS_PRIORITY[b.status] * 100 + b.runs.length * 10 - b.seq * 0.001
  return rankA >= rankB ? { source: b, target: a } : { source: a, target: b }
}

function pickBigTaskDirection(
  a: BigTaskItem,
  b: BigTaskItem,
  countByBt: ReadonlyMap<string, number>
): { source: BigTaskItem; target: BigTaskItem } {
  const rankA = (countByBt.get(a.id) ?? 0) * 10 + a.pinnedFacts.length * 3 - a.order * 0.01
  const rankB = (countByBt.get(b.id) ?? 0) * 10 + b.pinnedFacts.length * 3 - b.order * 0.01
  return rankA >= rankB ? { source: b, target: a } : { source: a, target: b }
}

function sharesFeishuThread(a: SubtaskItem, b: SubtaskItem): boolean {
  if (!a.feishuOrigin || !b.feishuOrigin || a.feishuOrigin.chatId !== b.feishuOrigin.chatId) {
    return false
  }
  const idsA = new Set(
    [a.feishuOrigin.messageId, a.feishuOrigin.rootId, a.feishuOrigin.threadId].filter(Boolean)
  )
  return [b.feishuOrigin.messageId, b.feishuOrigin.rootId, b.feishuOrigin.threadId].some(
    (id) => Boolean(id) && idsA.has(id!)
  )
}

function scoreSubtaskPair(
  a: SubtaskItem,
  b: SubtaskItem,
  req: { id: string; name: string },
  pairKey: string,
  now: number
): HeuristicMergeCandidate | null {
  const pA =
    a.routingProfile ??
    buildRoutingProfile({ title: a.title, notes: a.notes, diffStat: a.diffStat, now })
  const pB =
    b.routingProfile ??
    buildRoutingProfile({ title: b.title, notes: b.notes, diffStat: b.diffStat, now })
  const compactA = normalizeRoutingCompact(`${a.title} ${a.notes}`)
  const compactB = normalizeRoutingCompact(`${b.title} ${b.notes}`)
  if (
    pA.negativeTags.some(
      (neg) => neg.length >= 2 && compactB.includes(normalizeRoutingCompact(neg))
    ) ||
    pB.negativeTags.some(
      (neg) => neg.length >= 2 && compactA.includes(normalizeRoutingCompact(neg))
    )
  ) {
    return null
  }
  const signals: string[] = []
  let score = 0
  if (sharesFeishuThread(a, b)) {
    score += 3.5
    signals.push('同飞书话题')
  }
  const filesB = extractDiffFiles(b.diffStat)
  const sharedFiles = [...extractDiffFiles(a.diffStat)].filter((f) => filesB.has(f))
  if (sharedFiles.length > 0) {
    score += Math.min(4.5, sharedFiles.length * 2.5)
    signals.push(`共改 ${sharedFiles[0]!.split('/').pop()}`)
  }
  const sharedAliases = intersectLower(pA.entityAliases, pB.entityAliases)
  score += Math.min(3.2, sharedAliases.length * 1.4)
  signals.push(...sharedAliases.slice(0, 2))
  const sharedTags = intersectLower(pA.domainTags, pB.domainTags)
  score += Math.min(2.4, sharedTags.length * 0.9)
  signals.push(...sharedTags.slice(0, 2))
  const titleSim = bigramJaccard(a.title, b.title)
  if (titleSim >= 0.28) {
    score += titleSim * 3
    signals.push('标题高度相似')
  }
  score += a.bigTaskId === b.bigTaskId && score > 0 ? 0.35 : 0
  if (score < 2.2) {
    return null
  }
  const { source, target } = pickSubtaskDirection(a, b)
  const uniqueSignals = [...new Set(signals)].slice(0, 4)
  return {
    pairKey,
    kind: 'subtask_merge',
    requirementId: req.id,
    requirementName: req.name,
    sourceId: source.id,
    sourceLabel: `#${source.seq} ${source.title}`,
    targetId: target.id,
    targetLabel: `#${target.seq} ${target.title}`,
    score,
    confidence: Math.min(0.95, Number((0.55 + Math.min(score, 5) * 0.08).toFixed(2))),
    reason: `两张任务共享 ${uniqueSignals.join(' / ')}，疑似属于同一验收闭环，合并可避免重复会话与改冲突。`,
    sharedSignals: uniqueSignals
  }
}

function detectBigTaskCandidates(
  state: OrchestrationBoardState,
  reqById: ReadonlyMap<string, { id: string; name: string }>,
  dismissed: ReadonlySet<string>
): HeuristicMergeCandidate[] {
  const countByBt = new Map<string, number>()
  for (const sub of state.subtasks) {
    if (sub.status !== 'done') {
      countByBt.set(sub.bigTaskId, (countByBt.get(sub.bigTaskId) ?? 0) + 1)
    }
  }
  const btsByReq = new Map<string, BigTaskItem[]>()
  for (const bt of state.bigTasks) {
    const list = btsByReq.get(bt.requirementId) ?? []
    list.push(bt)
    btsByReq.set(bt.requirementId, list)
  }
  const out: HeuristicMergeCandidate[] = []
  for (const [reqId, list] of btsByReq) {
    const req = reqById.get(reqId)
    if (!req || list.length < 2) {
      continue
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!
        const b = list[j]!
        const pairKey = makeMergePairKey('big_task_merge', a.id, b.id)
        if (dismissed.has(pairKey)) {
          continue
        }
        const sharedTags = intersectLower(
          a.routingProfile?.domainTags ?? inferDomainTags(a.title),
          b.routingProfile?.domainTags ?? inferDomainTags(b.title)
        )
        const titleSim = bigramJaccard(a.title, b.title)
        const score = sharedTags.length * 1.3 + (titleSim >= 0.3 ? titleSim * 3 : 0)
        if (score < 2) {
          continue
        }
        const { source, target } = pickBigTaskDirection(a, b, countByBt)
        const uniqueSignals = [
          ...new Set([...sharedTags.slice(0, 3), ...(titleSim >= 0.3 ? ['主题重合'] : [])])
        ]
        out.push({
          pairKey,
          kind: 'big_task_merge',
          requirementId: req.id,
          requirementName: req.name,
          sourceId: source.id,
          sourceLabel: source.title,
          targetId: target.id,
          targetLabel: target.title,
          score,
          confidence: Math.min(0.92, Number((0.58 + Math.min(score, 4.5) * 0.075).toFixed(2))),
          reason: `两条大任务泳道在「${uniqueSignals.join(' / ')}」上高度重叠，合并后可收拢大任务数量。`,
          sharedSignals: uniqueSignals
        })
      }
    }
  }
  return out
}

export function detectHeuristicMergeCandidates(
  state: OrchestrationBoardState,
  now = Date.now()
): HeuristicMergeCandidate[] {
  const dismissed = new Set(state.mergeAdvisor?.dismissedPairKeys ?? [])
  const reqById = new Map(state.requirements.map((r) => [r.id, r]))
  const openByReq = new Map<string, SubtaskItem[]>()
  for (const sub of state.subtasks) {
    if (sub.status === 'done' || sub.ephemeral) {
      continue
    }
    const list = openByReq.get(sub.requirementId) ?? []
    list.push(sub)
    openByReq.set(sub.requirementId, list)
  }
  const candidates: HeuristicMergeCandidate[] = []
  for (const [reqId, list] of openByReq) {
    const req = reqById.get(reqId)
    if (!req || list.length < 2) {
      continue
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const pairKey = makeMergePairKey('subtask_merge', list[i]!.id, list[j]!.id)
        if (!dismissed.has(pairKey)) {
          const scored = scoreSubtaskPair(list[i]!, list[j]!, req, pairKey, now)
          if (scored) {
            candidates.push(scored)
          }
        }
      }
    }
  }
  return [...candidates, ...detectBigTaskCandidates(state, reqById, dismissed)]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
}
