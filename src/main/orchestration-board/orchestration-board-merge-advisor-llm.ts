import { runProcess } from '@orca/process-host'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  MergeSuggestionItem,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import type { HeuristicMergeCandidate } from '../../shared/orchestration-board/orchestration-merge-advisor'

const LLM_REVIEW_TIMEOUT_MS = 18_000
export const MAX_MERGE_SUGGESTIONS = 6

export type LlmReviewDecision = {
  pairKey: string
  shouldMerge: boolean
  sourceId?: string
  targetId?: string
  confidence: number
  reason: string
}

const MERGE_ADVISOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decisions'],
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['pairKey', 'shouldMerge', 'sourceId', 'targetId', 'confidence', 'reason'],
        properties: {
          pairKey: { type: 'string' },
          shouldMerge: { type: 'boolean' },
          sourceId: { type: 'string' },
          targetId: { type: 'string' },
          confidence: { type: 'number' },
          reason: { type: 'string' }
        }
      }
    }
  }
}

function resolveCliCandidates(name: 'traecli' | 'codex'): string[] {
  const ext = process.platform === 'win32' ? '.exe' : ''
  return [name, join(homedir(), '.local', 'bin', `${name}${ext}`)]
}

function pickAdvisorModel(state: OrchestrationBoardState): {
  cli: 'traecli' | 'codex'
  model: string
} {
  const miku = state.vocaloidRoster.find((bot) => bot.name.trim().toLowerCase() === 'miku')
  if (miku?.defaultEngine.agent === 'trae' && miku.defaultEngine.model.trim()) {
    return { cli: 'traecli', model: miku.defaultEngine.model.trim() }
  }
  const traeCat = state.agentCatalog.find((a) => a.id === 'trae' && a.available)
  const traeModel =
    traeCat?.models.find((m) => /glm-5\.4|gpt-6\.2/i.test(m.id))?.id ?? traeCat?.models[0]?.id
  if (traeModel) {
    return { cli: 'traecli', model: traeModel }
  }
  const codexCat = state.agentCatalog.find((a) => a.id === 'codex' && a.available)
  return {
    cli: 'codex',
    model:
      codexCat?.models.find((m) => /gemini-4-neon|gpt-6\.2/i.test(m.id))?.id ??
      'llmbox/gemini-4-neon'
  }
}

export function toMergeSuggestionItem(
  cand: HeuristicMergeCandidate,
  idx: number,
  now: number,
  overrides?: {
    flipped?: boolean
    confidence?: number
    reason?: string
    mode?: 'heuristic' | 'llm'
  }
): MergeSuggestionItem {
  const flipped = Boolean(overrides?.flipped)
  return {
    id: `ms-${now.toString(36)}-${idx}`,
    pairKey: cand.pairKey,
    kind: cand.kind,
    requirementId: cand.requirementId,
    requirementName: cand.requirementName,
    sourceId: flipped ? cand.targetId : cand.sourceId,
    sourceLabel: flipped ? cand.targetLabel : cand.sourceLabel,
    targetId: flipped ? cand.sourceId : cand.targetId,
    targetLabel: flipped ? cand.sourceLabel : cand.targetLabel,
    confidence: overrides?.confidence ?? cand.confidence,
    reason: overrides?.reason || cand.reason,
    sharedSignals: cand.sharedSignals,
    detectedAt: now,
    mode: overrides?.mode ?? 'heuristic'
  }
}

function buildMergeReviewPrompt(
  state: OrchestrationBoardState,
  candidates: readonly HeuristicMergeCandidate[]
): string {
  const subById = new Map(state.subtasks.map((s) => [s.id, s]))
  const btById = new Map(state.bigTasks.map((b) => [b.id, b]))
  const lines = candidates.map((cand, idx) => {
    if (cand.kind === 'subtask_merge') {
      const src = subById.get(cand.sourceId)
      const tgt = subById.get(cand.targetId)
      const srcNote = (src?.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
      const tgtNote = (tgt?.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
      return `${idx + 1}. [pairKey=${cand.pairKey}] 小任务合流（需求:${cand.requirementName}）\n   A[id=${cand.sourceId}]: ${cand.sourceLabel} (${src?.status ?? '-'}, runs=${src?.runs.length ?? 0})${srcNote ? ` | ${srcNote}` : ''}\n   B[id=${cand.targetId}]: ${cand.targetLabel} (${tgt?.status ?? '-'}, runs=${tgt?.runs.length ?? 0})${tgtNote ? ` | ${tgtNote}` : ''}\n   信号: ${cand.sharedSignals.join(', ')}`
    }
    const src = btById.get(cand.sourceId)
    const tgt = btById.get(cand.targetId)
    return `${idx + 1}. [pairKey=${cand.pairKey}] 大任务合并（需求:${cand.requirementName}）\n   A[id=${cand.sourceId}]: ${src?.title ?? cand.sourceLabel}\n   B[id=${cand.targetId}]: ${tgt?.title ?? cand.targetLabel}\n   信号: ${cand.sharedSignals.join(', ')}`
  })
  return [
    '你是编排看板的「合并助手」审核器。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '审查规则：',
    '1. 宁缺毋滥：只有当两张小任务属于同一接口/缺陷/PR 验收闭环（合并后减少重复会话与代码冲突），或两条大任务主题明显重合时，才返回 shouldMerge=true。',
    '2. 独立职责禁止合并：哪怕同属一个大任务，如果改不同模块、可独立验收上线（如“实验拦截”vs“通用Emoji支持”），必须 shouldMerge=false。',
    '3. sourceId 是将被并入并归档的一方，targetId 是保留继续推进的主任务；请从候选的 A/B 中选择合理方向，并给出一句简洁中文 reason（<=45字）。',
    `--- 待审候选对 ---\n${lines.join('\n')}`
  ].join('\n\n')
}

export function parseMergeReviewDecisions(raw: string): LlmReviewDecision[] | null {
  const match = raw.trim().match(/\{[\s\S]*\}/)
  if (!match) {
    return null
  }
  try {
    const parsed = JSON.parse(match[0]) as { decisions?: unknown }
    if (!Array.isArray(parsed.decisions)) {
      return null
    }
    return parsed.decisions
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        pairKey: typeof item.pairKey === 'string' ? item.pairKey : '',
        shouldMerge: Boolean(item.shouldMerge),
        sourceId: typeof item.sourceId === 'string' ? item.sourceId : undefined,
        targetId: typeof item.targetId === 'string' ? item.targetId : undefined,
        confidence: typeof item.confidence === 'number' ? item.confidence : 0,
        reason: typeof item.reason === 'string' ? item.reason.trim() : ''
      }))
      .filter((item) => Boolean(item.pairKey))
  } catch {
    return null
  }
}

export function applyMergeReviewDecisions(
  candidates: readonly HeuristicMergeCandidate[],
  decisions: readonly LlmReviewDecision[],
  now: number
): MergeSuggestionItem[] {
  const byPair = new Map(candidates.map((cand) => [cand.pairKey, cand]))
  const out: MergeSuggestionItem[] = []
  for (const dec of decisions) {
    if (!dec.shouldMerge || dec.confidence < 0.7) {
      continue
    }
    const cand = byPair.get(dec.pairKey)
    if (!cand) {
      continue
    }
    out.push(
      toMergeSuggestionItem(cand, out.length, now, {
        flipped: dec.sourceId === cand.targetId && dec.targetId === cand.sourceId,
        confidence: Math.min(0.98, Math.max(0.7, Number(dec.confidence.toFixed(2)))),
        reason: dec.reason,
        mode: 'llm'
      })
    )
  }
  return out.slice(0, MAX_MERGE_SUGGESTIONS)
}

export async function reviewCandidatesWithLlm(
  state: OrchestrationBoardState,
  candidates: readonly HeuristicMergeCandidate[],
  now: number
): Promise<MergeSuggestionItem[] | null> {
  const prompt = buildMergeReviewPrompt(state, candidates)
  const { cli, model } = pickAdvisorModel(state)
  const tempDir = await mkdtemp(join(tmpdir(), 'orca-merge-advisor-'))
  const schemaPath = join(tempDir, 'schema.json')
  const outputPath = join(tempDir, 'out.json')
  try {
    await writeFile(schemaPath, JSON.stringify(MERGE_ADVISOR_SCHEMA), 'utf8')
    const args = [
      'exec',
      '-C',
      tempDir,
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '-s',
      'read-only',
      '-c',
      'model_reasoning_effort=low',
      '-m',
      model,
      '--output-schema',
      schemaPath,
      '-o',
      outputPath,
      prompt
    ]
    for (const bin of resolveCliCandidates(cli)) {
      try {
        const res = await runProcess({
          program: bin,
          args,
          cwd: tempDir,
          timeoutMs: LLM_REVIEW_TIMEOUT_MS
        })
        if (res.code !== 0) {
          continue
        }
        const raw = await readFile(outputPath, 'utf8').catch(() => res.stdout)
        const decisions = parseMergeReviewDecisions(raw)
        if (decisions) {
          return applyMergeReviewDecisions(candidates, decisions, now)
        }
      } catch {
        // Try next binary candidate.
      }
    }
    return null
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
