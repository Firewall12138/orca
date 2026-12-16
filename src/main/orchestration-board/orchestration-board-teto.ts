import type {
  OrchestrationBoardState,
  TetoDistillRequest,
  TetoDistillResult
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { inspectGitWorktree } from './orchestration-board-handoff'
import { readStructuredSessionLastReply } from './orchestration-board-session-delivery'
import { orchestrationBoardStore } from './orchestration-board-store'
import {
  readTetoMemoryHints,
  recordTetoDistillActivity
} from './orchestration-board-teto-bot-memory'
import { invokeTetoCli, pickTetoModelCandidates } from './orchestration-board-teto-cli'
import {
  buildTetoDistillPrompt,
  dedupeTetoLines,
  MAX_PINNED_FACTS,
  parseTetoDistillResultJson,
  syncTetoDistillToL2Note,
  type TetoDistillParsed
} from './orchestration-board-teto-memory'
export { pickTetoFastCompressModels, pickTetoModelCandidates } from './orchestration-board-teto-cli'
export { compressSubtaskMergeWithTeto } from './orchestration-board-teto-compress'

export {
  buildTetoDistillPrompt,
  buildTetoMergeCompressPrompt,
  formatTetoCompactMergePrompt,
  isSystemAutoMergeReason,
  parseTetoDistillResultJson,
  parseTetoMergeCompressJson,
  syncTetoDistillToL2Note,
  type TetoDistillParsed,
  type TetoMergeCompressParsed
} from './orchestration-board-teto-memory'

const TETO_DISTILL_TIMEOUT_MS = 25_000

export async function runTetoMemoryDistill(
  runtime: OrcaRuntimeService | undefined,
  request: TetoDistillRequest,
  options?: {
    getState?: () => Promise<OrchestrationBoardState>
    mutate?: (
      updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
    ) => Promise<OrchestrationBoardState>
    tetoHomeDir?: string
    tetoMemoryHints?: readonly string[]
    runLlm?: (prompt: string) => Promise<string | null>
    readLastReply?: (sessionId: string) => Promise<string | null>
    inspectWorktree?: (worktreePath: string) => Promise<{ diffStat: string }>
    timeoutMs?: number
  }
): Promise<TetoDistillResult> {
  const getState = options?.getState ?? (() => orchestrationBoardStore.getState())
  const mutate = options?.mutate ?? ((u) => orchestrationBoardStore.mutate(u))
  const state = await getState()
  const requirement = state.requirements.find((r) => r.id === request.requirementId)
  const bigTask = state.bigTasks.find((b) => b.id === request.targetBigTaskId)
  if (!requirement || !bigTask) {
    return {
      ok: false,
      updatedPinnedFacts: false,
      l2NotePath: null,
      summary: '目标需求或大任务不存在，跳过 Teto 记忆提炼'
    }
  }

  const readReply =
    options?.readLastReply ??
    ((sessionId: string) => readStructuredSessionLastReply(runtime, sessionId))
  const inspectWt = options?.inspectWorktree ?? inspectGitWorktree
  const [lastReply, gitInfo] = await Promise.all([
    request.sessionId ? readReply(request.sessionId).catch(() => null) : Promise.resolve(null),
    requirement.worktreePath
      ? inspectWt(requirement.worktreePath).catch(() => ({ diffStat: '' }))
      : Promise.resolve({ diffStat: '' })
  ])
  const shouldPersistBotMemory = !options?.runLlm || Boolean(runtime || options?.tetoHomeDir)
  const memoryHints =
    options?.tetoMemoryHints ??
    (shouldPersistBotMemory
      ? await readTetoMemoryHints({ runtime, homeDir: options?.tetoHomeDir })
      : [])

  const baseFactsSnapshot = [...bigTask.pinnedFacts]
  const prompt = buildTetoDistillPrompt({
    kind: request.kind,
    requirement,
    bigTask: {
      ...bigTask,
      pinnedFacts: request.mergedFacts?.length
        ? dedupeTetoLines([...bigTask.pinnedFacts, ...request.mergedFacts], 14)
        : bigTask.pinnedFacts
    },
    sourceTitle: request.sourceTitle,
    sourceSeq: request.sourceSeq,
    sourceNotes: request.sourceNotes,
    userNote: request.userNote,
    lastReply,
    diffStat: gitInfo.diffStat,
    tetoMemoryHints: memoryHints
  })

  let parsed: TetoDistillParsed | null = null
  if (options?.runLlm) {
    const raw = await options.runLlm(prompt).catch(() => null)
    parsed = raw ? parseTetoDistillResultJson(raw) : null
  } else {
    const timeoutMs = options?.timeoutMs ?? TETO_DISTILL_TIMEOUT_MS
    for (const candidate of pickTetoModelCandidates(state)) {
      const res = await invokeTetoCli({ ...candidate, prompt, timeoutMs })
      if (res.ok) {
        parsed = parseTetoDistillResultJson(res.raw)
        if (parsed) {
          break
        }
      }
    }
  }

  if (!parsed) {
    return {
      ok: false,
      updatedPinnedFacts: false,
      l2NotePath: null,
      summary: 'Teto CLI 暂不可用，已保留确定性归档结果'
    }
  }

  let updatedPinnedFacts = false
  if (parsed.pinnedFacts.length > 0) {
    await mutate((prev) => {
      const current = prev.bigTasks.find((bt) => bt.id === request.targetBigTaskId)
      if (!current) {
        return prev
      }
      const baseSet = new Set(baseFactsSnapshot)
      const concurrentAdditions = current.pinnedFacts.filter((f) => !baseSet.has(f))
      const nextFacts = dedupeTetoLines(
        [...parsed!.pinnedFacts, ...concurrentAdditions],
        MAX_PINNED_FACTS
      )
      updatedPinnedFacts = true
      return {
        ...prev,
        bigTasks: prev.bigTasks.map((bt) =>
          bt.id === request.targetBigTaskId
            ? { ...bt, pinnedFacts: nextFacts, updatedAt: Date.now() }
            : bt
        )
      }
    })
  }

  const l2NotePath = await syncTetoDistillToL2Note({
    basicMemoryRoot: state.memory.basicMemoryRoot,
    requirement,
    bigTaskTitle: bigTask.title,
    kind: request.kind,
    sourceTitle: request.sourceTitle,
    sourceSeq: request.sourceSeq,
    summary: parsed.summary,
    l2Bullets: parsed.l2Bullets
  }).catch(() => null)

  if (shouldPersistBotMemory) {
    await recordTetoDistillActivity({
      kind: request.kind,
      requirementName: requirement.name,
      bigTaskTitle: bigTask.title,
      sourceTitle: request.sourceTitle,
      sourceSeq: request.sourceSeq,
      summary: parsed.summary,
      l2Bullets: parsed.l2Bullets,
      l2NotePath,
      runtime,
      homeDir: options?.tetoHomeDir
    }).catch(() => undefined)
  }

  return {
    ok: true,
    updatedPinnedFacts,
    l2NotePath,
    summary: parsed.summary || `Teto 已完成「${bigTask.title}」记忆合流`
  }
}

// Serialize distill jobs per big task so concurrent merges/completions never race on pinnedFacts.
const tailByBigTaskId = new Map<string, Promise<void>>()

export function scheduleTetoMemoryDistill(
  runtime: OrcaRuntimeService | undefined,
  request: TetoDistillRequest
): TetoDistillResult {
  const prev = tailByBigTaskId.get(request.targetBigTaskId) ?? Promise.resolve()
  const next = prev
    .catch(() => undefined)
    .then(() => runTetoMemoryDistill(runtime, request).then(() => undefined))
    .catch(() => undefined)
    .finally(() => {
      if (tailByBigTaskId.get(request.targetBigTaskId) === next) {
        tailByBigTaskId.delete(request.targetBigTaskId)
      }
    })
  tailByBigTaskId.set(request.targetBigTaskId, next)
  return {
    ok: true,
    accepted: true,
    updatedPinnedFacts: false,
    l2NotePath: null,
    summary: '已提交 Teto 后台异步记忆提炼'
  }
}
