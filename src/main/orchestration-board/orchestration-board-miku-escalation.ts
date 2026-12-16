import type {
  GumiPreTriageHint,
  MikuDispatchResult,
  OrchestrationBoardState,
  RichAttachment,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import type { DispatchToMikuInput, MikuDispatcherDeps } from './orchestration-board-miku'
import { buildMikuTriagePrompt } from './orchestration-board-miku-helpers'

function upsertEscalatedStagingCard(args: {
  state: OrchestrationBoardState
  input: DispatchToMikuInput
  title: string
  body: string
  attachments: RichAttachment[]
  now: number
}): { nextState: OrchestrationBoardState; cardId: string } {
  const existingCard = args.input.stagingCardId
    ? args.state.stagingCards.find((card) => card.id === args.input.stagingCardId)
    : null
  const cardId =
    existingCard?.id ?? `stg-${args.now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const stagingCards: StagingCard[] = existingCard
    ? args.state.stagingCards.map((card) =>
        card.id === existingCard.id
          ? {
              ...card,
              body: args.body || card.body,
              attachments: args.attachments.length > 0 ? args.attachments : card.attachments,
              classifying: false,
              pendingMiku: true
            }
          : card
      )
    : [
        {
          id: cardId,
          title: args.title,
          body: args.body,
          attachments: args.attachments,
          source: args.input.source ?? 'local',
          requirementId: args.input.preferredRequirementId ?? null,
          suggestion: null,
          classifying: false,
          pendingMiku: true,
          feishuOrigin: args.input.feishuOrigin ?? null,
          createdAt: args.now
        },
        ...args.state.stagingCards
      ]
  return { nextState: { ...args.state, stagingCards }, cardId }
}

export async function executeMikuEscalation(args: {
  deps: MikuDispatcherDeps
  input: DispatchToMikuInput
  state: OrchestrationBoardState
  title: string
  body: string
  attachments: RichAttachment[]
  reason: string
  gumiHint?: GumiPreTriageHint | null
  now: number
}): Promise<MikuDispatchResult> {
  const { nextState, cardId } = upsertEscalatedStagingCard(args)
  await args.deps.replaceState(nextState)
  const images = args.attachments
    .filter(
      (att): att is RichAttachment & { path: string } => att.kind === 'image' && Boolean(att.path)
    )
    .map((att) => ({ path: att.path }))
  const botReply = await args.deps.sendToMikuBot(
    buildMikuTriagePrompt({
      title: args.title,
      body: args.body,
      attachments: args.attachments,
      stagingCardId: cardId,
      mikuRoutesDir: args.deps.mikuRoutesDir,
      state: nextState,
      gumiHint: args.gumiHint
    }),
    images
  )
  if (!botReply.ok) {
    const latest = await args.deps.getState()
    if (latest.stagingCards.some((card) => card.id === cardId && card.pendingMiku)) {
      await args.deps.replaceState({
        ...latest,
        stagingCards: latest.stagingCards.map((card) =>
          card.id === cardId ? { ...card, pendingMiku: false } : card
        )
      })
    }
  }
  return {
    outcome: 'miku_triage',
    requirementId: null,
    requirementName: null,
    bigTaskId: null,
    bigTaskTitle: null,
    subtaskId: null,
    subtaskSeq: null,
    stagingCardId: cardId,
    reason: args.reason,
    decisionMode: 'miku_bot',
    mikuNotified: botReply.ok,
    mikuSessionId: botReply.sessionId,
    ...(botReply.error ? { mikuError: botReply.error } : {})
  }
}
