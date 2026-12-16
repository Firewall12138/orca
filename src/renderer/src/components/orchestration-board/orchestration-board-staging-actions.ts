import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  RichAttachment,
  StagingCard,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext } from './orchestration-board-actions'
import { moveSubtaskStatusAction } from './orchestration-board-transition-actions'

const STATUS_LABELS: Record<SubtaskStatus, string> = {
  waiting: '等待中',
  running: '进行中',
  awaiting_reply: '需我介入',
  blocked: '阻塞/需介入',
  reviewing: '待验收',
  done: '已完成'
}

export async function addStagingCardAction(
  ctx: BoardActionContext,
  input: {
    text: string
    attachments?: RichAttachment[]
    source?: StagingCard['source']
    requirementId?: string | null
  }
): Promise<StagingCard> {
  const now = Date.now()
  const firstLine = (input.text.split('\n').find((line) => line.trim()) || '新待办附件').trim()
  const card: StagingCard = {
    id: `stg-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: firstLine.slice(0, 30),
    body: input.text.trim(),
    attachments: input.attachments ?? [],
    source: input.source ?? 'local',
    requirementId: input.requirementId ?? null,
    suggestion: null,
    classifying: input.requirementId == null,
    feishuOrigin: null,
    createdAt: now
  }
  // Main-process auto-classifier observes `classifying: true` and resolves suggestion asynchronously.
  await ctx.mutate((prev) => ({ ...prev, stagingCards: [card, ...prev.stagingCards] }))
  return card
}

export async function deleteStagingCardAction(
  ctx: BoardActionContext,
  cardId: string
): Promise<void> {
  const card = ctx.getState().stagingCards.find((item) => item.id === cardId)
  if (!card) {
    return
  }
  const now = Date.now()
  await ctx.mutate((prev) => ({
    ...prev,
    stagingCards: prev.stagingCards.filter((item) => item.id !== cardId),
    archive: [
      {
        id: `arc-${now.toString(36)}`,
        kind: 'deleted_staging' as const,
        title: card.title,
        reason: '已从待办收件箱移入回收站',
        targetId: null,
        targetLabel: null,
        archivedAt: now,
        snapshot: { stagingCard: card }
      },
      ...prev.archive
    ]
  }))
  toast.info('已移入归档回收站')
}

export async function bindExternalWaitAction(
  ctx: BoardActionContext,
  input: {
    subtask: SubtaskItem
    title: string
    scriptId: string | null
    customCommand: string | null
    wakePrompt?: string | null
    intervalSec?: number
  }
): Promise<void> {
  const now = Date.now()
  const waitId = `wait-${now.toString(36)}`
  const latestSessionId =
    input.subtask.runs.toReversed().find((run) => run.sessionId)?.sessionId ?? null
  const intervalSec = Math.max(10, Math.round(input.intervalSec ?? 30))
  await ctx.mutate((prev) => ({
    ...prev,
    externalWaits: [
      {
        id: waitId,
        requirementId: input.subtask.requirementId,
        subtaskId: input.subtask.id,
        subtaskSeq: input.subtask.seq,
        sessionId: latestSessionId,
        title: input.title,
        scriptId: input.scriptId,
        customCommand: input.customCommand,
        wakePrompt: input.wakePrompt?.trim() || null,
        status: 'watching' as const,
        lastCheckedAt: null,
        lastOutput: '已交由后台 0-Token 探针定时轮询',
        intervalSec,
        maxWaitSec: 3600,
        consecutiveFailures: 0,
        autoWake: true,
        terminalOutcome: null,
        deliveryStatus: 'pending' as const,
        deliveryMessage: null,
        deliveredAt: null,
        createdAt: now
      },
      ...prev.externalWaits
    ],
    subtasks: prev.subtasks.map((s) =>
      s.id === input.subtask.id ? { ...s, externalWaitId: waitId, updatedAt: now } : s
    )
  }))
  toast.success(`已为 #${input.subtask.seq} 绑定外部等待`)
}

export async function removeExternalWaitAction(
  ctx: BoardActionContext,
  input: {
    waitId: string
    nextStatus: SubtaskStatus | 'keep'
  },
  dispatchedRunIds?: Set<string>
): Promise<void> {
  const wait = ctx.getState().externalWaits.find((item) => item.id === input.waitId)
  if (!wait) {
    return
  }
  const now = Date.now()
  await ctx.mutate((prev) => ({
    ...prev,
    externalWaits: prev.externalWaits.filter((item) => item.id !== input.waitId),
    subtasks: prev.subtasks.map((sub) =>
      sub.id === wait.subtaskId
        ? {
            ...sub,
            externalWaitId: sub.externalWaitId === input.waitId ? null : sub.externalWaitId,
            updatedAt: now
          }
        : sub
    )
  }))
  if (input.nextStatus !== 'keep') {
    const linked = ctx.getState().subtasks.find((sub) => sub.id === wait.subtaskId)
    if (linked && linked.status !== input.nextStatus) {
      const res = await moveSubtaskStatusAction(
        ctx,
        linked.id,
        input.nextStatus,
        `[已移除外部探测] ${wait.title}`,
        dispatchedRunIds
      )
      if (res.needsUrgentFallback) {
        toast.info(
          `已删除外部探测「${wait.title}」，#${wait.subtaskSeq} 当前大任务无空闲主槽，已保持排队`
        )
        return
      }
    }
    toast.success(
      `已删除外部探测，并将 #${wait.subtaskSeq} 切换为「${STATUS_LABELS[input.nextStatus]}」`
    )
    return
  }
  toast.success(`已删除外部探测「${wait.title}」`)
}
export async function renameRequirementAction(
  ctx: BoardActionContext,
  snapshot: DashboardSnapshot,
  requirementId: string,
  nextName: string
): Promise<void> {
  const trimmed = nextName.trim()
  if (!trimmed) {
    return
  }
  const target = ctx.getState().requirements.find((req) => req.id === requirementId)
  if (!target || target.name === trimmed) {
    return
  }
  await ctx.mutate((prev) => ({
    ...prev,
    requirements: prev.requirements.map((req) =>
      req.id === requirementId ? { ...req, name: trimmed } : req
    )
  }))
  if (target.worktreeId) {
    const ws = snapshot.workspaces?.find((item) => item.worktreeId === target.worktreeId)
    await useAppStore
      .getState()
      .updateWorktreeMeta(
        target.worktreeId,
        { displayName: trimmed },
        ws?.executionHostId ? { executionHostId: ws.executionHostId } : undefined
      )
  }
}
