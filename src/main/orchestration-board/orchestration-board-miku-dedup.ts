import type {
  GumiPreTriageHint,
  MikuDispatchResult,
  OrchestrationBoardState,
  RichAttachment,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'
import { normalizeRoutingCompact } from '../../shared/orchestration-board/orchestration-routing-profile'
import type { DispatchToMikuInput, MikuDispatcherDeps } from './orchestration-board-miku'
import { executeAppendToSubtaskDispatch } from './orchestration-board-miku-executors'
import { stripStagingCard } from './orchestration-board-miku-helpers'

export function resolveGumiHintForDispatch(
  state: OrchestrationBoardState,
  input: DispatchToMikuInput
): GumiPreTriageHint | null {
  if (input.gumiHint) {
    return input.gumiHint
  }
  const card = input.stagingCardId
    ? state.stagingCards.find((item) => item.id === input.stagingCardId)
    : undefined
  return card?.suggestion ? { ...card.suggestion, summary: card.summary } : null
}

export function isSingleEmptyPreferredTarget(
  state: OrchestrationBoardState,
  preferredRequirementId?: string | null
): boolean {
  if (!preferredRequirementId) {
    return false
  }
  const req = state.requirements.find((r) => r.id === preferredRequirementId)
  if (!req) {
    return false
  }
  return (
    state.bigTasks.filter((bt) => bt.requirementId === req.id).length <= 1 &&
    state.subtasks.filter(
      (sub) => sub.requirementId === req.id && sub.status !== 'done' && !sub.ephemeral
    ).length === 0
  )
}

const QUOTED_BLOCK_RE = /\n*\[(?:引用原消息|引用合并转发记录|完整话题记录)\]\n([\s\S]*)$/
const SIMPLE_HTML_TAG_RE = /<\/?(?:p|div|br)\s*\/?>/gi

export function splitQuotedFeishuBody(rawBody: string): {
  leadText: string
  quotedText: string
} {
  const match = QUOTED_BLOCK_RE.exec(rawBody)
  if (!match) {
    return { leadText: rawBody.replace(SIMPLE_HTML_TAG_RE, ' ').trim(), quotedText: '' }
  }
  const leadText = rawBody.slice(0, match.index).replace(SIMPLE_HTML_TAG_RE, ' ').trim()
  const quotedText = (match[1] ?? '').replace(SIMPLE_HTML_TAG_RE, ' ').trim()
  return { leadText, quotedText }
}

/** Detect short trigger/nudge replies ("帮我刷点数", "处理一下") that add no new parameters to a quoted running task. */
function isShortNudgeWithoutNewInfo(leadText: string): boolean {
  const stripped = leadText.replace(/[\s，。！？!?,.:：;；、~`'"()（）【】[\]]+/g, '').trim()
  if (!stripped) {
    return true
  }
  if (stripped.length > 16) {
    return false
  }
  if (/\d{3,}|https?:\/\/|[a-z0-9_/-]{4,}/i.test(leadText)) {
    return false
  }
  return true
}

export function findCorrelatedOpenSubtask(
  state: OrchestrationBoardState,
  input: {
    feishuOrigin?: DispatchToMikuInput['feishuOrigin']
    body: string
    attachments?: readonly RichAttachment[]
    preferredRequirementId?: string | null
    gumiHint?: GumiPreTriageHint | null
  }
): {
  subtask: SubtaskItem
  alreadyContained: boolean
  effectiveBody: string
  reason: string
} | null {
  const openSubs = state.subtasks
    .filter((sub) => sub.status !== 'done' && !sub.ephemeral)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const { leadText, quotedText } = splitQuotedFeishuBody(input.body)
  const compactBody = normalizeRoutingCompact(input.body)
  const compactLead = normalizeRoutingCompact(leadText)
  const compactQuoted = normalizeRoutingCompact(quotedText)
  const hasAttachments = (input.attachments?.length ?? 0) > 0

  const origin = input.feishuOrigin
  if (origin) {
    const incomingIds = new Set(
      [origin.messageId, origin.rootId, origin.threadId].filter((v): v is string => Boolean(v))
    )
    if (incomingIds.size > 0) {
      const threadMatch = openSubs.find((sub) => {
        const sources = [
          sub.feishuOrigin,
          ...(sub.pendingInstructions ?? []).map((entry) => entry.feishuOrigin)
        ]
        return sources.some(
          (source) =>
            source?.chatId === origin.chatId &&
            [source.messageId, source.rootId, source.threadId].some(
              (id) => id && incomingIds.has(id)
            )
        )
      })
      if (threadMatch) {
        const compactNotes = normalizeRoutingCompact(threadMatch.notes)
        const bodyContained =
          compactBody.length >= 20 &&
          (compactNotes.includes(compactBody) ||
            (compactBody.length >= 80 && compactNotes.includes(compactBody.slice(0, 120))))
        const quotedContained =
          compactQuoted.length >= 20 &&
          (compactNotes.includes(compactQuoted) ||
            (compactQuoted.length >= 80 && compactNotes.includes(compactQuoted.slice(0, 120))))
        const leadRedundant =
          !hasAttachments &&
          (!compactLead ||
            compactNotes.includes(compactLead) ||
            (quotedContained && isShortNudgeWithoutNewInfo(leadText)))
        const alreadyContained =
          !hasAttachments && (bodyContained || (quotedContained && leadRedundant))
        const effectiveBody = quotedContained && leadText ? leadText : input.body
        return {
          subtask: threadMatch,
          alreadyContained,
          effectiveBody,
          reason: alreadyContained
            ? `该飞书转发记录已合并在任务 #${threadMatch.seq} 中，自动去重防重复建卡`
            : `同飞书话题/引用消息自动归入任务 #${threadMatch.seq}`
        }
      }
    }
  }

  if (compactBody.length >= 60) {
    const preferredReqId = input.preferredRequirementId ?? input.gumiHint?.requirementId ?? null
    const bodyProbe = compactBody.slice(0, 120)
    const contentMatch = openSubs.find((sub) => {
      if (preferredReqId && sub.requirementId !== preferredReqId && compactBody.length < 100) {
        return false
      }
      const compactNotes = normalizeRoutingCompact(sub.notes)
      if (compactNotes.length < 60) {
        return false
      }
      return compactNotes.includes(bodyProbe) || compactBody.includes(compactNotes.slice(0, 120))
    })
    if (contentMatch) {
      const compactNotes = normalizeRoutingCompact(contentMatch.notes)
      const alreadyContained =
        !hasAttachments && (compactNotes.includes(compactBody) || compactNotes.includes(bodyProbe))
      return {
        subtask: contentMatch,
        alreadyContained,
        effectiveBody: input.body,
        reason: alreadyContained
          ? `内容已包含在进行中任务 #${contentMatch.seq} 中，自动去重防重复建卡`
          : `与进行中任务 #${contentMatch.seq} 上下文高度重合，自动归并`
      }
    }
  }

  return null
}

export async function executeCorrelatedSubtaskDispatch(args: {
  deps: MikuDispatcherDeps
  input: DispatchToMikuInput
  state: OrchestrationBoardState
  body: string
  title: string
  attachments: RichAttachment[]
  gumiHint?: GumiPreTriageHint | null
  now: number
}): Promise<MikuDispatchResult | null> {
  const correlated = findCorrelatedOpenSubtask(args.state, {
    feishuOrigin: args.input.feishuOrigin,
    body: args.body,
    attachments: args.attachments,
    preferredRequirementId: args.input.preferredRequirementId,
    gumiHint: args.gumiHint
  })
  if (!correlated) {
    return null
  }
  if (correlated.alreadyContained) {
    const req = args.state.requirements.find((r) => r.id === correlated.subtask.requirementId)
    const bt = args.state.bigTasks.find((b) => b.id === correlated.subtask.bigTaskId)
    await args.deps.replaceState(stripStagingCard(args.state, args.input.stagingCardId))
    return {
      outcome: correlated.subtask.status === 'running' ? 'appended_running' : 'appended_waiting',
      requirementId: correlated.subtask.requirementId,
      requirementName: req?.name ?? null,
      bigTaskId: correlated.subtask.bigTaskId,
      bigTaskTitle: bt?.title ?? null,
      subtaskId: correlated.subtask.id,
      subtaskSeq: correlated.subtask.seq,
      stagingCardId: null,
      reason: correlated.reason,
      decisionMode: 'explicit_ref',
      confidence: 1,
      deliveredInMain: true,
      mikuNotified: false,
      mikuSessionId: null
    }
  }
  return executeAppendToSubtaskDispatch({
    deps: args.deps,
    input: args.input,
    state: args.state,
    targetSub: correlated.subtask,
    body: correlated.effectiveBody,
    title: args.title,
    attachments: args.attachments,
    reason: correlated.reason,
    decisionMode: 'explicit_ref',
    confidence: 1,
    canSplitAsNew: true,
    now: args.now
  })
}
