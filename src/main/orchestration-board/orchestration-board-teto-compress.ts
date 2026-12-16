import type {
  OrchestrationBoardState,
  TetoMergeCompressRequest,
  TetoMergeCompressResult
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { orchestrationBoardStore } from './orchestration-board-store'
import {
  readTetoMemoryHints,
  recordTetoMergeCompressActivity
} from './orchestration-board-teto-bot-memory'
import {
  buildTetoMergeCompressPrompt,
  formatTetoCompactMergePrompt,
  isSystemAutoMergeReason,
  parseTetoMergeCompressJson,
  TETO_MERGE_COMPRESS_SCHEMA
} from './orchestration-board-teto-memory'
import { invokeTetoCli, pickTetoFastCompressModels } from './orchestration-board-teto-cli'

const TETO_MERGE_COMPRESS_TIMEOUT_MS = 14_000

export async function compressSubtaskMergeWithTeto(
  runtime: OrcaRuntimeService | undefined,
  request: TetoMergeCompressRequest,
  options?: {
    getState?: () => Promise<OrchestrationBoardState>
    tetoHomeDir?: string
    tetoMemoryHints?: readonly string[]
    runLlm?: (prompt: string) => Promise<string | null>
    timeoutMs?: number
  }
): Promise<TetoMergeCompressResult> {
  const getState = options?.getState ?? (() => orchestrationBoardStore.getState())
  const state = await getState()
  const reqName = state.requirements.find((r) => r.id === request.requirementId)?.name ?? '当前需求'
  const btTitle =
    state.bigTasks.find((b) => b.id === request.targetBigTaskId)?.title ?? '当前大任务'
  const trimmedReason = request.userReason?.trim() ?? ''
  const hasSubstantiveUserReason = !isSystemAutoMergeReason(trimmedReason)
  const hasNewAttachments = Boolean(request.hasNewUserAttachments)
  const shouldPersist = !options?.runLlm || Boolean(runtime || options?.tetoHomeDir)

  const finalize = async (result: TetoMergeCompressResult): Promise<TetoMergeCompressResult> => {
    if (shouldPersist) {
      await recordTetoMergeCompressActivity({
        requirementName: reqName,
        bigTaskTitle: btTitle,
        sourceSeq: request.sourceSeq,
        sourceTitle: request.sourceTitle,
        targetSeq: request.targetSeq,
        targetTitle: request.targetTitle,
        sourceAttachmentCount: request.sourceAttachments?.length ?? 0,
        result,
        runtime,
        homeDir: options?.tetoHomeDir
      }).catch(() => undefined)
    }
    return result
  }

  // 0-Token short-circuit: source & target already share the exact same live session and user added nothing new.
  if (request.sharesSession && !hasSubstantiveUserReason && !hasNewAttachments) {
    return finalize({
      ok: true,
      mode: 'same_session_skip',
      shouldNotifyTargetSession: false,
      compactPrompt: '',
      summary: `#${request.sourceSeq} 与 #${request.targetSeq} 共用同一热会话且无新指令，已免唤醒直接合流`,
      completedItems: [],
      pendingItems: []
    })
  }

  const memoryHints =
    options?.tetoMemoryHints ??
    (shouldPersist ? await readTetoMemoryHints({ runtime, homeDir: options?.tetoHomeDir }) : [])
  const prompt = buildTetoMergeCompressPrompt({
    requirementName: reqName,
    bigTaskTitle: btTitle,
    request,
    tetoMemoryHints: memoryHints
  })

  let parsed = null as ReturnType<typeof parseTetoMergeCompressJson>
  let modelUsed: string | undefined
  if (options?.runLlm) {
    const raw = await options.runLlm(prompt).catch(() => null)
    parsed = raw ? parseTetoMergeCompressJson(raw) : null
    modelUsed = 'custom-fast-llm'
  } else {
    const timeoutMs = options?.timeoutMs ?? TETO_MERGE_COMPRESS_TIMEOUT_MS
    for (const candidate of pickTetoFastCompressModels(state)) {
      const res = await invokeTetoCli({
        ...candidate,
        schema: TETO_MERGE_COMPRESS_SCHEMA,
        prompt,
        timeoutMs
      })
      if (res.ok) {
        parsed = parseTetoMergeCompressJson(res.raw)
        if (parsed) {
          modelUsed = candidate.model
          break
        }
      }
    }
  }

  if (parsed) {
    const compactPrompt = formatTetoCompactMergePrompt({
      sourceSeq: request.sourceSeq,
      sourceTitle: request.sourceTitle,
      targetSeq: request.targetSeq,
      userReason: trimmedReason,
      summary: parsed.summary,
      completedItems: parsed.completedItems,
      pendingItems: parsed.pendingItems,
      sourceAttachments: request.sourceAttachments
    })
    const hasWorkToWake =
      parsed.needsAction ||
      parsed.pendingItems.length > 0 ||
      hasSubstantiveUserReason ||
      hasNewAttachments
    return finalize({
      ok: true,
      mode: hasWorkToWake ? 'llm_compressed' : 'no_pending_skip',
      shouldNotifyTargetSession: hasWorkToWake,
      compactPrompt,
      summary: parsed.summary || `已压缩 #${request.sourceSeq} 合并上下文`,
      completedItems: parsed.completedItems,
      pendingItems: parsed.pendingItems,
      modelUsed
    })
  }

  // Deterministic compact fallback: still never dumps raw multi-turn notes or old images.
  const fallbackSummary = (
    request.sourceLastReply?.trim() ||
    request.sourceNotes.trim() ||
    request.sourceTitle
  )
    .replace(/\s+/g, ' ')
    .slice(0, 220)
  const compactPrompt = formatTetoCompactMergePrompt({
    sourceSeq: request.sourceSeq,
    sourceTitle: request.sourceTitle,
    targetSeq: request.targetSeq,
    userReason: trimmedReason,
    summary: fallbackSummary,
    completedItems: [],
    pendingItems: hasSubstantiveUserReason ? [trimmedReason] : [],
    sourceAttachments: request.sourceAttachments
  })
  return finalize({
    ok: true,
    mode: 'fallback_compact',
    shouldNotifyTargetSession:
      !request.sharesSession || hasSubstantiveUserReason || hasNewAttachments,
    compactPrompt,
    summary: fallbackSummary.slice(0, 110),
    completedItems: [],
    pendingItems: hasSubstantiveUserReason ? [trimmedReason] : []
  })
}
