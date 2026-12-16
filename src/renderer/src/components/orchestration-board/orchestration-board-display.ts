import type {
  OrchestrationBoardState,
  BigTaskTopology,
  EngineSelection,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import { boardPreview } from '../../../../shared/orchestration-board/orchestration-instructions'
import { matchLiveCardForSession } from '../../../../shared/orchestration-board/orchestration-session-identity'
import {
  buildSessionOwnerMap,
  latestSessionIdentity
} from '../../../../shared/orchestration-board/orchestration-session-ownership'

export function boardActivities(
  state: OrchestrationBoardState,
  cards: DashboardSnapshot['cards'],
  liveByPane: ReadonlyMap<string, { toolName?: string; lastAssistantMessage?: string }>
): ReadonlyMap<string, string> {
  const activities = new Map<string, string>()
  const ownerBySession = buildSessionOwnerMap(state)
  for (const sub of state.subtasks) {
    if (sub.status !== 'running') {
      continue
    }
    const identity = latestSessionIdentity(sub, state.bigTasks)
    if (identity.sessionId && ownerBySession.get(identity.sessionId) !== sub.id) {
      continue
    }
    const worktreeId = state.requirements.find((req) => req.id === sub.requirementId)?.worktreeId
    const card = matchLiveCardForSession(cards, { ...identity, worktreeId })
    const live = card && liveByPane.get(card.paneKey)
    const run = sub.runs.find((item) => item.id === sub.activeRunId)
    let activity = run?.instruction?.title ?? '等待会话反馈'
    if (run?.awaitingDispatch) {
      activity = '正在投递接力指令'
    } else if (!identity.sessionId && !identity.tabId) {
      activity = '等待启动确认'
    } else if (card?.dotState === 'working') {
      activity = live?.toolName
        ? `正在使用 ${live.toolName}`
        : live?.lastAssistantMessage || card.lastAgentMessage || activity
    }
    activities.set(sub.id, boardPreview(activity).replace(/\s+/g, ' ').slice(0, 120))
  }
  return activities
}

export const BIG_TASK_TOPOLOGY_OPTIONS: readonly {
  value: BigTaskTopology
  label: string
  hint: string
}[] = [
  { value: 'dag', label: '有向任务流', hint: '按阶段串联推进，适合需求方案到交付' },
  { value: 'triage_pipeline', label: '分拣流水线', hint: '持续接入工单/反馈并分流处理' },
  { value: 'iterative_pool', label: '迭代任务池', hint: '多个独立小任务并行/排队消耗' }
]

export function shortModelName(model: string): string {
  const trimmed = model.trim()
  if (!trimmed) {
    return '默认'
  }
  return trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed
}

export function formatEngineShortLabel(engine: EngineSelection): string {
  return `${engine.agent.toUpperCase()} · ${shortModelName(engine.model)}`
}

export function formatEngineFullTitle(engine: EngineSelection): string {
  const model = engine.model || '默认'
  const effort = engine.effort ? ` (${engine.effort})` : ''
  const max = engine.contextSize === 'max' ? ' · Max' : ''
  return `${engine.agent.toUpperCase()} · ${model}${effort}${max}`
}

export function statusLabel(status: SubtaskStatus): string {
  switch (status) {
    case 'waiting':
      return '等待中'
    case 'running':
      return '进行中'
    case 'awaiting_reply':
      return '待回复'
    case 'blocked':
      return '已阻断'
    case 'reviewing':
      return '待验收'
    case 'done':
      return '已完成'
  }
}

export function statusDotClass(status: SubtaskStatus): string {
  switch (status) {
    case 'running':
      return 'bg-board-chain-running'
    case 'waiting':
      return 'bg-board-chain-queued'
    case 'awaiting_reply':
      return 'bg-agent-question'
    case 'blocked':
      return 'bg-destructive'
    case 'reviewing':
      return 'bg-foreground/75'
    case 'done':
      return 'bg-muted-foreground/30'
  }
}

export type SubtaskStatusCounts = {
  total: number
  waiting: number
  running: number
  attention: number
  reviewing: number
  done: number
}

export function countSubtasksByColumn(subtasks: readonly SubtaskItem[]): SubtaskStatusCounts {
  let waiting = 0
  let running = 0
  let attention = 0
  let reviewing = 0
  let done = 0
  for (const sub of subtasks) {
    if (sub.status === 'waiting') {
      waiting += 1
    } else if (sub.status === 'running') {
      running += 1
    } else if (sub.status === 'awaiting_reply' || sub.status === 'blocked') {
      attention += 1
    } else if (sub.status === 'reviewing') {
      reviewing += 1
    } else if (sub.status === 'done') {
      done += 1
    }
  }
  return { total: subtasks.length, waiting, running, attention, reviewing, done }
}

export function formatBoardTimestamp(ts: number): string {
  if (!ts) {
    return '-'
  }
  const date = new Date(ts)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}

// Hysteresis prevents ResizeObserver oscillation near the expand/collapse boundary.
const SPARE_EXPAND_THRESHOLD = 56
const SPARE_COLLAPSE_THRESHOLD = 44

export function resolveNextSpareVisible(prevVisible: boolean, height: number): boolean {
  return prevVisible ? height >= SPARE_COLLAPSE_THRESHOLD : height >= SPARE_EXPAND_THRESHOLD
}
