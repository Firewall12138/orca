import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  RichAttachment,
  StagingCard,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BoardActionContext } from './orchestration-board-actions'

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
  await ctx.mutate((prev) => ({ ...prev, stagingCards: [card, ...prev.stagingCards] }))
  if (card.requirementId === null) {
    const suggestion = await window.api.orchestrationBoard.suggestStaging({
      title: card.title,
      body: card.body
    })
    await ctx.mutate((prev) => ({
      ...prev,
      stagingCards: prev.stagingCards.map((item) =>
        item.id === card.id ? { ...item, classifying: false, suggestion } : item
      )
    }))
  }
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
  }
): Promise<void> {
  const now = Date.now()
  const waitId = `wait-${now.toString(36)}`
  await ctx.mutate((prev) => ({
    ...prev,
    externalWaits: [
      {
        id: waitId,
        requirementId: input.subtask.requirementId,
        subtaskId: input.subtask.id,
        subtaskSeq: input.subtask.seq,
        title: input.title,
        scriptId: input.scriptId,
        customCommand: input.customCommand,
        status: 'watching' as const,
        lastCheckedAt: null,
        lastOutput: '',
        intervalSec: 60,
        autoWake: true,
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
