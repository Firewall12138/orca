import type {
  BigTaskItem,
  OrchestrationBoardState,
  SessionSlot,
  SubtaskItem,
  SubtaskStatus
} from './orchestration-board-types'
import { buildRoutingProfile } from './orchestration-routing-profile'

export type SettledTurnClassification =
  | { kind: 'ready_for_review' }
  | { kind: 'needs_attention'; status: 'awaiting_reply' | 'blocked'; prompt: string }

const PREMATURE_NEXT_STEP_RE =
  /(接下来我会|下一步我会|下面我将|下面我会|马上开始|即将开始|准备开始|随后我会|稍后我会|我将开始|我将一并修复|我会一并修复|现在开始修复|修正条件后继续|并行查询.{0,20}(?:状态|结果)|继续轮询|next,?\s*i(?:'ll| will)|i(?:'ll| will)\s+now\s+(?:fix|implement|update|edit|proceed)|let me now\s+(?:fix|implement|update|edit))/i

const NEEDS_CONFIRMATION_RE =
  /(请确认|请先确认|但请确认|待你.{0,10}确认|等你.{0,10}确认|需你.{0,10}确认|需要你确认|需要您确认|需要确认|需确认|待确认|等待人工|人工点击确认|请回复|回复[「“"'【]?确认|同步放行|以放行|是否放行|确认后(?:即刻|再|我再|开始|创建|执行|推进|修改|发布)|等你回复|请一并说明|请告知|请明确|请指示|请拍板|请提供|请补充|告诉我即可|可选方向|选哪个|选哪种|你觉得.*吗|你希望我|是否继续|是否同意|是否允许|要不要|拍板|which option|would you like me to|please confirm|reply.*confirm|confirm.*proceed|awaiting.*confirmation|let me know (?:which|if you))/i

const OPENING_GATE_RE =
  /(待你.{0,12}确认|等你.{0,12}确认|需你.{0,12}确认|请回复[「“"'【]?确认|确认后(?:即刻|再|立即)(?:创建|执行|推进|修改|发布|提交)|待确认[:：]|执行失败[:：])/i

function nonEmptyLines(message: string): string[] {
  return message
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function extractTailLines(message: string): string {
  const lines = nonEmptyLines(message)
  if (lines.length === 0) {
    return ''
  }
  const tail = lines.slice(-12).join('\n')
  return tail.length > 1200 ? tail.slice(-1200) : tail
}

function isDirectQuestionLine(line: string): boolean {
  if (line.startsWith('#') || line.startsWith('|') || line.startsWith('```')) {
    return false
  }
  const withoutUrls = line.replace(/https?:\/\/\S+/g, '')
  return /[?？]\s*(?:喵)?\s*$/.test(withoutUrls.trim())
}

function clipSnippet(text: string, maxLen = 180): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLen) {
    return normalized
  }
  return `${normalized.slice(0, maxLen - 1)}…`
}

/** Classify a settled agent turn so unfinished plans, failures, interrupts, and questions land in Attention instead of Done/Reviewing. */
export function classifySettledTurnOutcome(input: {
  dotState: 'working' | 'blocked' | 'waiting' | 'done' | 'idle'
  finishedAt: number | null
  verdict?: string
  lastAgentMessage?: string
}): SettledTurnClassification {
  const message = input.lastAgentMessage?.trim() ?? ''
  const tail = extractTailLines(message)

  if (input.verdict === 'failed' || input.verdict === 'failure') {
    return {
      kind: 'needs_attention',
      status: 'blocked',
      prompt: tail
        ? `Agent 执行失败：${clipSnippet(tail)}`
        : 'Agent 本轮执行失败，请检查会话日志后处理。'
    }
  }

  if (
    input.verdict === 'interrupted' ||
    input.verdict === 'unconfirmed' ||
    (input.dotState === 'idle' && input.finishedAt === null)
  ) {
    return {
      kind: 'needs_attention',
      status: 'awaiting_reply',
      prompt: '本轮已停止、被替代或结果未经确认，接力已暂停。请检查原会话。'
    }
  }

  if (/^(?:执行|验证|测试|构建|部署|启动|提交)失败(?:[:：，。！\s]|$)/.test(message)) {
    return {
      kind: 'needs_attention',
      status: 'blocked',
      prompt: clipSnippet(message)
    }
  }

  if (tail) {
    const tailLines = tail.split('\n')
    const openingHead = nonEmptyLines(message).slice(0, 4).join('\n').slice(0, 420)
    if (PREMATURE_NEXT_STEP_RE.test(tail)) {
      const hitLine =
        tailLines.toReversed().find((line) => PREMATURE_NEXT_STEP_RE.test(line)) ?? tail
      return {
        kind: 'needs_attention',
        status: 'awaiting_reply',
        prompt: `Agent 仅输出了排查或后续计划便提前结束，尚未完成修复：${clipSnippet(hitLine)}`
      }
    }
    const questionLine = tailLines.toReversed().find(isDirectQuestionLine)
    const confirmLine = tailLines
      .toReversed()
      .find((line) => NEEDS_CONFIRMATION_RE.test(line.replace(/(?:不需要|无需|不需)确认/g, '')))
    const openingGateLine = OPENING_GATE_RE.test(openingHead)
      ? nonEmptyLines(openingHead).find((line) => OPENING_GATE_RE.test(line))
      : undefined
    if (confirmLine || questionLine || openingGateLine) {
      const hitLine =
        openingGateLine ?? confirmLine ?? questionLine ?? tailLines.at(-1)?.trim() ?? tail
      return {
        kind: 'needs_attention',
        status: 'awaiting_reply',
        prompt: clipSnippet(hitLine)
      }
    }
  }

  return { kind: 'ready_for_review' }
}

/** Release the occupied slot and move the subtask into Attention (`awaiting_reply` or `blocked`) with an actionable prompt. */
export function releaseSlotForAttention(
  state: OrchestrationBoardState,
  subtask: SubtaskItem,
  slot: SessionSlot | null,
  liveTabId: string | null,
  targetStatus: 'awaiting_reply' | 'blocked',
  prompt: string,
  now: number
): OrchestrationBoardState {
  const nextBigTasks: BigTaskItem[] = state.bigTasks.map((bt) => {
    if (bt.id !== subtask.bigTaskId) {
      return bt
    }
    const nextSlots =
      slot?.kind === 'temporary'
        ? bt.slots.filter((s) => s.id !== slot.id)
        : bt.slots.map((s) =>
            slot && s.id === slot.id
              ? {
                  ...s,
                  busySubtaskId: null,
                  tabId: liveTabId ?? s.tabId,
                  lastUsedAt: now
                }
              : s
          )
    return { ...bt, slots: nextSlots, updatedAt: now }
  })
  const nextSubtasks = state.subtasks.map((item) =>
    item.id !== subtask.id
      ? item
      : {
          ...item,
          status: targetStatus as SubtaskStatus,
          slotId: null,
          question: {
            kind: targetStatus === 'blocked' ? ('clarify' as const) : ('decision' as const),
            prompt
          },
          routingProfile: buildRoutingProfile({
            title: item.title,
            notes: item.notes,
            diffStat: item.diffStat,
            existing: item.routingProfile,
            intentKind: item.ephemeral ? 'ephemeral' : undefined,
            now
          }),
          updatedAt: now,
          runs: item.runs.map((run) =>
            run.id === item.activeRunId
              ? { ...run, tabId: liveTabId ?? run.tabId, endedAt: run.endedAt ?? now }
              : run
          )
        }
  )
  return { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }
}
