import type {
  OrchestrationBoardState,
  StagingCard,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { recordGumiStagingClassification } from './orchestration-board-gumi-activity'
import {
  buildStagingClassifyPrompt,
  classifyStagingCardFull,
  classifyStagingCardRequirement,
  parseStagingClassifyJson,
  parseStagingClassifyResultJson,
  STAGING_RULE_SHORTCIRCUIT_CONFIDENCE,
  type StagingClassificationResult
} from './orchestration-board-staging-classify-llm'
import { orchestrationBoardStore } from './orchestration-board-store'

export {
  buildStagingClassifyPrompt,
  classifyStagingCardFull,
  classifyStagingCardRequirement,
  parseStagingClassifyJson,
  parseStagingClassifyResultJson,
  STAGING_RULE_SHORTCIRCUIT_CONFIDENCE,
  type StagingClassificationResult
}

const MAX_CONCURRENT_CLASSIFICATIONS = 2

function buildCardFingerprint(state: OrchestrationBoardState, card: StagingCard): string {
  const reqIds = state.requirements.map((r) => r.id).join(',')
  return `${card.title.slice(0, 80)}::${card.body.slice(0, 200)}::${reqIds}`
}

export type StagingAutoClassifierDeps = {
  getState: () => Promise<OrchestrationBoardState>
  mutate: (
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ) => Promise<OrchestrationBoardState>
  classify: (
    state: OrchestrationBoardState,
    card: Pick<StagingCard, 'title' | 'body'>
  ) => Promise<StagingClassificationResult | StagingSuggestion | null>
  onClassified?: (info: {
    cardId: string
    originalTitle: string
    finalTitle: string
    body: string
    summary: string | null
    suggestion: StagingSuggestion | null
  }) => void | Promise<void>
}

function normalizeClassifyResult(
  raw: StagingClassificationResult | StagingSuggestion | null
): StagingClassificationResult {
  if (!raw) {
    return { suggestion: null, cleanTitle: null, summary: null }
  }
  if ('requirementId' in raw) {
    return { suggestion: raw, cleanTitle: null, summary: null }
  }
  return raw
}

export function createStagingAutoClassifier(deps: StagingAutoClassifierDeps) {
  const inFlightIds = new Set<string>()
  const attemptedFingerprints = new Map<string, string>()
  const queue: string[] = []
  let activeCount = 0

  const runNext = () => {
    while (activeCount < MAX_CONCURRENT_CLASSIFICATIONS && queue.length > 0) {
      const cardId = queue.shift()!
      activeCount += 1
      void processCard(cardId).finally(() => {
        activeCount -= 1
        inFlightIds.delete(cardId)
        runNext()
      })
    }
  }

  const processCard = async (cardId: string) => {
    const snapshot = await deps.getState()
    const card = snapshot.stagingCards.find((item) => item.id === cardId)
    if (!card || card.requirementId !== null || card.pendingMiku) {
      return
    }
    attemptedFingerprints.set(cardId, buildCardFingerprint(snapshot, card))
    const rawResult = await deps
      .classify(snapshot, { title: card.title, body: card.body })
      .catch(() => null)
    const result = normalizeClassifyResult(rawResult)
    let applied: {
      cardId: string
      originalTitle: string
      finalTitle: string
      body: string
      summary: string | null
      suggestion: StagingSuggestion | null
    } | null = null
    await deps.mutate((prev) => {
      const current = prev.stagingCards.find((item) => item.id === cardId)
      if (!current || current.requirementId !== null || current.pendingMiku) {
        return prev
      }
      const validSuggestion =
        result.suggestion &&
        prev.requirements.some((req) => req.id === result.suggestion!.requirementId)
          ? result.suggestion
          : null
      const finalTitle = result.cleanTitle || current.title
      const finalSummary = result.summary ?? current.summary ?? null
      applied = {
        cardId,
        originalTitle: current.title,
        finalTitle,
        body: current.body || current.title,
        summary: finalSummary,
        suggestion: validSuggestion
      }
      return {
        ...prev,
        stagingCards: prev.stagingCards.map((item) =>
          item.id === cardId
            ? {
                ...item,
                title: finalTitle,
                body: item.body || item.title,
                summary: finalSummary,
                classifying: false,
                suggestion: validSuggestion
              }
            : item
        )
      }
    })
    if (applied && deps.onClassified) {
      void Promise.resolve(deps.onClassified(applied)).catch(() => undefined)
    }
  }

  const scheduleCard = (cardId: string) => {
    if (inFlightIds.has(cardId)) {
      return
    }
    inFlightIds.add(cardId)
    queue.push(cardId)
    runNext()
  }

  const handleState = (state: OrchestrationBoardState) => {
    for (const card of state.stagingCards) {
      if (card.requirementId === null && card.classifying && !card.pendingMiku) {
        scheduleCard(card.id)
      }
    }
  }

  const sweepUnclassified = async () => {
    const state = await deps.getState()
    const targetIds = state.stagingCards
      .filter((card) => {
        if (card.requirementId !== null || card.pendingMiku || inFlightIds.has(card.id)) {
          return false
        }
        if (card.classifying) {
          return true
        }
        return (
          card.suggestion === null &&
          attemptedFingerprints.get(card.id) !== buildCardFingerprint(state, card)
        )
      })
      .map((card) => card.id)
    if (targetIds.length === 0) {
      return
    }
    const targetSet = new Set(targetIds)
    await deps.mutate((prev) => ({
      ...prev,
      stagingCards: prev.stagingCards.map((card) =>
        targetSet.has(card.id) && card.requirementId === null && !card.pendingMiku
          ? { ...card, classifying: true }
          : card
      )
    }))
    for (const cardId of targetIds) {
      scheduleCard(cardId)
    }
  }

  return { scheduleCard, handleState, sweepUnclassified }
}

let installed = false

export function installStagingAutoClassifier(runtime?: OrcaRuntimeService): void {
  if (installed) {
    return
  }
  installed = true
  const controller = createStagingAutoClassifier({
    getState: () => orchestrationBoardStore.getState(),
    mutate: (updater) => orchestrationBoardStore.mutate(updater),
    classify: (state, card) => classifyStagingCardFull(state, card, { runtime }),
    onClassified: (info) => recordGumiStagingClassification({ ...info, runtime })
  })
  orchestrationBoardStore.onChanged((nextState) => {
    controller.handleState(nextState)
  })
  if (!isBackgroundLaunch()) {
    setTimeout(() => {
      void controller.sweepUnclassified().catch(() => undefined)
    }, 1200)
  }
}
