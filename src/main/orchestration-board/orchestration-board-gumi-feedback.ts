import type {
  OrchestrationBoardState,
  StagingCard,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  buildGumiTriageNoteText,
  gumiTriageItemUid,
  gumiTriageNoteId,
  upsertGumiBotItem,
  writeGumiHomeChatNote
} from './orchestration-board-gumi-activity'
import {
  appendGumiTriageLog,
  cleanGumiInline,
  recordGumiRoutingMemory
} from './orchestration-board-gumi-memory'
import {
  diffManualNamingCorrections,
  recordGumiNamingCorrection
} from './orchestration-board-gumi-naming'

export type GumiRoutingFeedbackKind = 'accepted' | 'corrected' | 'manual' | 'deleted'

export type GumiStagingFeedbackEvent = {
  cardId: string
  cardTitle: string
  cardSummary: string | null
  kind: GumiRoutingFeedbackKind
  suggestedReqName: string | null
  actualReqId: string | null
  actualReqName: string | null
}

function resolveFeedbackKind(
  suggested: StagingSuggestion | null | undefined,
  actualReqId: string
): 'accepted' | 'corrected' | 'manual' {
  if (!suggested) {
    return 'manual'
  }
  return suggested.requirementId === actualReqId ? 'accepted' : 'corrected'
}

/**
 * Diffs consecutive board states to detect every user resolution on a staging card
 * (accept suggestion, accept-all, manual drag/reassignment, direct dispatch, or delete).
 */
export function diffStagingCardFeedback(
  prev: OrchestrationBoardState,
  next: OrchestrationBoardState
): GumiStagingFeedbackEvent[] {
  const reqNameOf = (state: OrchestrationBoardState, reqId: string | null): string | null =>
    reqId ? (state.requirements.find((r) => r.id === reqId)?.name ?? null) : null

  const nextById = new Map(next.stagingCards.map((c) => [c.id, c]))
  const prevArchiveIds = new Set(prev.archive.map((a) => a.id))
  const newDeletedEntries = next.archive.filter(
    (entry) => !prevArchiveIds.has(entry.id) && entry.kind === 'deleted_staging'
  )
  const newDeletedCardIds = new Set(
    newDeletedEntries
      .map((entry) => entry.snapshot.stagingCard?.id)
      .filter((id): id is string => Boolean(id))
  )
  const newDeletedTitles = new Set(newDeletedEntries.map((entry) => entry.title))
  const prevSubtaskIds = new Set(prev.subtasks.map((s) => s.id))
  const newlyAddedSubtasks = next.subtasks.filter((s) => !prevSubtaskIds.has(s.id))
  const events: GumiStagingFeedbackEvent[] = []

  for (const prevCard of prev.stagingCards) {
    const nextCard = nextById.get(prevCard.id)
    if (nextCard) {
      if (nextCard.requirementId && nextCard.requirementId !== prevCard.requirementId) {
        const suggested = prevCard.suggestion ?? nextCard.suggestion
        events.push({
          cardId: nextCard.id,
          cardTitle: nextCard.title,
          cardSummary: nextCard.summary ?? null,
          kind: resolveFeedbackKind(suggested, nextCard.requirementId),
          suggestedReqName: suggested?.requirementName ?? null,
          actualReqId: nextCard.requirementId,
          actualReqName: reqNameOf(next, nextCard.requirementId)
        })
      }
      continue
    }

    if (newDeletedCardIds.has(prevCard.id) || newDeletedTitles.has(prevCard.title)) {
      events.push({
        cardId: prevCard.id,
        cardTitle: prevCard.title,
        cardSummary: prevCard.summary ?? null,
        kind: 'deleted',
        suggestedReqName: prevCard.suggestion?.requirementName ?? null,
        actualReqId: null,
        actualReqName: null
      })
      continue
    }

    if (prevCard.requirementId === null) {
      const matchedSub =
        newlyAddedSubtasks.length === 1
          ? newlyAddedSubtasks[0]
          : newlyAddedSubtasks.find((s) => s.title === prevCard.title)
      const actualReqId = matchedSub?.requirementId ?? null
      const actualReqName = reqNameOf(next, actualReqId)
      events.push(
        actualReqId && actualReqName
          ? {
              cardId: prevCard.id,
              cardTitle: prevCard.title,
              cardSummary: prevCard.summary ?? null,
              kind: resolveFeedbackKind(prevCard.suggestion, actualReqId),
              suggestedReqName: prevCard.suggestion?.requirementName ?? null,
              actualReqId,
              actualReqName
            }
          : {
              cardId: prevCard.id,
              cardTitle: prevCard.title,
              cardSummary: prevCard.summary ?? null,
              kind: 'deleted',
              suggestedReqName: prevCard.suggestion?.requirementName ?? null,
              actualReqId: null,
              actualReqName: null
            }
      )
    } else {
      const actualReqName =
        reqNameOf(next, prevCard.requirementId) ?? reqNameOf(prev, prevCard.requirementId)
      if (actualReqName) {
        events.push({
          cardId: prevCard.id,
          cardTitle: prevCard.title,
          cardSummary: prevCard.summary ?? null,
          kind: resolveFeedbackKind(prevCard.suggestion, prevCard.requirementId),
          suggestedReqName: prevCard.suggestion?.requirementName ?? null,
          actualReqId: prevCard.requirementId,
          actualReqName
        })
      }
    }
  }

  return events
}

export async function recordGumiStagingFeedback(
  event: GumiStagingFeedbackEvent,
  options?: {
    cardSuggestion?: StagingSuggestion | null
    runtime?: OrcaRuntimeService
    homeDir?: string
    at?: number
  }
): Promise<void> {
  const title = cleanGumiInline(event.cardTitle, 60)
  const at = options?.at ?? Date.now()

  if (event.kind === 'deleted') {
    const feedbackLine = '主人反馈：该待办已从收件箱移除'
    const noteText = buildGumiTriageNoteText({
      title,
      summary: event.cardSummary,
      suggestion: options?.cardSuggestion ?? null,
      feedbackLine
    })
    await Promise.allSettled([
      appendGumiTriageLog(`[移除] 「${title}」已从待办收件箱删除`, {
        runtime: options?.runtime,
        homeDir: options?.homeDir,
        at
      }),
      writeGumiHomeChatNote(options?.runtime, gumiTriageNoteId(event.cardId), noteText),
      upsertGumiBotItem(options?.runtime, {
        uid: gumiTriageItemUid(event.cardId),
        title: `[分拣] ${title}`,
        description: noteText,
        comment: feedbackLine,
        closeAs: 'canceled',
        closeNote: '待办已从收件箱移除'
      })
    ])
    return
  }

  if (!event.actualReqName) {
    return
  }

  const feedbackLine =
    event.kind === 'accepted'
      ? `主人反馈：已采纳 → ${event.actualReqName}（路由经验已沉淀进 GUMI 记忆）`
      : event.kind === 'corrected'
        ? `主人反馈：改判 → ${event.actualReqName}${
            event.suggestedReqName ? `（原建议 ${event.suggestedReqName}）` : ''
          }，已沉淀进 GUMI 记忆`
        : `主人反馈：手动归类 → ${event.actualReqName}（已沉淀进 GUMI 记忆）`

  const logLine =
    event.kind === 'accepted'
      ? `[采纳] 「${title}」→「${event.actualReqName}」`
      : event.kind === 'corrected'
        ? `[纠偏] 「${title}」→「${event.actualReqName}」（原建议「${event.suggestedReqName ?? '-'}」）`
        : `[手动归类] 「${title}」→「${event.actualReqName}」`

  const noteText = buildGumiTriageNoteText({
    title,
    summary: event.cardSummary,
    suggestion: options?.cardSuggestion ?? null,
    feedbackLine
  })

  await Promise.allSettled([
    recordGumiRoutingMemory(
      {
        clue: title,
        actualReqName: event.actualReqName,
        suggestedReqName: event.suggestedReqName,
        kind: event.kind,
        at
      },
      { runtime: options?.runtime, homeDir: options?.homeDir }
    ),
    appendGumiTriageLog(logLine, {
      runtime: options?.runtime,
      homeDir: options?.homeDir,
      at
    }),
    writeGumiHomeChatNote(options?.runtime, gumiTriageNoteId(event.cardId), noteText),
    upsertGumiBotItem(options?.runtime, {
      uid: gumiTriageItemUid(event.cardId),
      title: `[分拣] ${title}`,
      description: noteText,
      comment: feedbackLine,
      closeAs: 'done',
      closeNote: `归属「${event.actualReqName}」（${
        event.kind === 'accepted' ? '已采纳' : event.kind === 'corrected' ? '已纠偏' : '已手动归类'
      }）`
    })
  ])
}

let feedbackWatcherInstalled = false

export function installGumiFeedbackWatcher(
  store: {
    onChanged: (
      listener: (next: OrchestrationBoardState, prev: OrchestrationBoardState) => void
    ) => () => void
  },
  runtime?: OrcaRuntimeService
): void {
  if (feedbackWatcherInstalled) {
    return
  }
  feedbackWatcherInstalled = true
  const recordedResolution = new Map<string, string>()

  store.onChanged((next, prev) => {
    for (const correction of diffManualNamingCorrections(prev, next)) {
      void recordGumiNamingCorrection(correction, { runtime }).catch(() => undefined)
    }
    const events = diffStagingCardFeedback(prev, next)
    for (const event of events) {
      const dedupeKey = `${event.kind}:${event.actualReqId ?? 'deleted'}`
      if (recordedResolution.get(event.cardId) === dedupeKey) {
        continue
      }
      recordedResolution.set(event.cardId, dedupeKey)
      if (recordedResolution.size > 500) {
        const first = recordedResolution.keys().next().value
        if (first) {
          recordedResolution.delete(first)
        }
      }
      const prevCard: StagingCard | undefined = prev.stagingCards.find((c) => c.id === event.cardId)
      void recordGumiStagingFeedback(event, {
        cardSuggestion: prevCard?.suggestion ?? null,
        runtime
      }).catch(() => undefined)
    }
  })
}
