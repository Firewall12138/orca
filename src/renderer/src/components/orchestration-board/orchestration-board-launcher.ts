import { toast } from 'sonner'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { settleAgentTabLaunch } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-host-agents'
import type {
  DashboardCard,
  DashboardSnapshot
} from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { DEFAULT_ENGINE } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import { assembleSubtaskLaunchPrompt } from './orchestration-board-events'

export type LaunchedSessionBinding = {
  tabId: string | null
  sessionId: string | null
}

export async function launchNativeSubtaskSession(input: {
  state: OrchestrationBoardState
  requirement: RequirementItem | null
  bigTask: BigTaskItem
  subtask: SubtaskItem
  engine: EngineSelection
  handoffAnchor?: string
  extraNote?: string
}): Promise<LaunchedSessionBinding> {
  const worktreeId = input.requirement?.worktreeId
  if (!worktreeId) {
    return { tabId: null, sessionId: null }
  }
  const prompt = assembleSubtaskLaunchPrompt(input)
  const sessionOptions: Record<string, string> = {
    ...(input.engine.model ? { model: input.engine.model } : {}),
    ...(input.engine.effort ? { effort: input.engine.effort } : {}),
    ...(input.engine.contextSize ? { contextSize: input.engine.contextSize } : {})
  }
  const outcome = launchAgentInNewTabWithOutcome(
    {
      requestId: `orch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      agent: input.engine.agent,
      worktreeId,
      requestedSurface: 'chat',
      sessionOptions,
      chatSessionOptions: sessionOptions,
      prompt,
      promptDelivery: 'auto-submit',
      activate: false
    },
    false
  )
  if (!outcome || 'refused' in outcome) {
    return { tabId: null, sessionId: null }
  }
  const settled = await settleAgentTabLaunch(outcome).catch(() => null)
  const sessionId =
    settled && 'sessionId' in settled && typeof settled.sessionId === 'string'
      ? settled.sessionId
      : null
  return { tabId: sessionId ? `agent-session:${sessionId}` : null, sessionId }
}

export function focusNativeSubtaskSession(input: {
  worktreeId: string | null
  tabId: string | null
  sessionId: string | null
  snapshot: DashboardSnapshot
  onAfterReveal?: () => void
}): boolean {
  const matchedCard =
    input.snapshot.cards.find(
      (card) =>
        (input.tabId && card.tabId === input.tabId) ||
        (input.worktreeId &&
          card.worktreeId === input.worktreeId &&
          input.sessionId &&
          card.tabId.includes(input.sessionId))
    ) ??
    (input.worktreeId
      ? input.snapshot.cards.find((card) => card.worktreeId === input.worktreeId)
      : undefined)

  const targetWorktreeId = matchedCard?.worktreeId ?? input.worktreeId
  const targetTabId = matchedCard?.tabId ?? input.tabId
  if (!targetWorktreeId || !targetTabId) {
    toast.info('当前任务尚未绑定可跳转的 Worktree 会话，请先启动或绑定工作区')
    return false
  }
  const revealed = revealDashboardAgent({
    repoId: matchedCard?.repoId ?? '',
    worktreeId: targetWorktreeId,
    tabId: targetTabId,
    leafId: matchedCard?.leafId ?? null,
    executionHostId: matchedCard?.executionHostId ?? undefined
  })
  if (revealed) {
    input.onAfterReveal?.()
  }
  return revealed
}

/** Sync Orca's active worktrees into board requirements without overwriting custom user names. */
export function syncWorkspacesIntoRequirements(
  state: OrchestrationBoardState,
  snapshot: DashboardSnapshot,
  excludedBotWorktreeIds: ReadonlySet<string> = new Set()
): OrchestrationBoardState {
  const liveWorkspaces = (snapshot.workspaces ?? []).filter(
    (ws) => !excludedBotWorktreeIds.has(ws.worktreeId)
  )
  const liveByWorktreeId = new Map(liveWorkspaces.map((ws) => [ws.worktreeId, ws]))
  let changed = false

  // Drop bot homes previously synced before bot exclusion existed.
  const droppedReqIds = new Set<string>()
  const syncedReqs: RequirementItem[] = []
  const existingByWorktreeId = new Set<string>()
  for (const req of state.requirements) {
    if (req.worktreeId && excludedBotWorktreeIds.has(req.worktreeId)) {
      droppedReqIds.add(req.id)
      changed = true
      continue
    }
    if (req.worktreeId) {
      existingByWorktreeId.add(req.worktreeId)
      const live = liveByWorktreeId.get(req.worktreeId)
      if (live) {
        const liveName = (live.worktreeName || live.repoName || req.name).trim()
        const liveRepo = live.repoName || req.repoName
        const liveBranch = live.worktreeName || req.branch
        if (req.name !== liveName || req.repoName !== liveRepo || req.branch !== liveBranch) {
          changed = true
          syncedReqs.push({ ...req, name: liveName, repoName: liveRepo, branch: liveBranch })
          continue
        }
      }
    }
    syncedReqs.push(req)
  }

  const now = Date.now()
  const addedReqs: RequirementItem[] = []
  const addedBigTasks: BigTaskItem[] = []
  for (const ws of liveWorkspaces) {
    if (existingByWorktreeId.has(ws.worktreeId)) {
      continue
    }
    changed = true
    const reqId = `req-${ws.worktreeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-12)}-${addedReqs.length}`
    const label = (ws.worktreeName || ws.repoName || '工作区').trim()
    addedReqs.push({
      id: reqId,
      name: label,
      worktreeId: ws.worktreeId,
      worktreePath: null,
      repoName: ws.repoName,
      branch: ws.worktreeName,
      assignedBotId: null,
      constraints: [],
      autoNamingPending: false,
      lastActiveAt: now,
      createdAt: now
    })
    addedBigTasks.push({
      id: `bt-init-${reqId}`,
      requirementId: reqId,
      title: '主链路开发',
      topology: 'dag',
      defaultEngine: DEFAULT_ENGINE,
      slots: [
        {
          id: `slot-init-${reqId}`,
          label: '主对话 #1',
          kind: 'persistent',
          busySubtaskId: null,
          sessionId: null,
          tabId: null,
          engine: DEFAULT_ENGINE,
          lastUsedAt: now
        }
      ],
      pinnedFacts: [],
      order: 0,
      createdAt: now,
      updatedAt: now
    })
  }
  if (!changed) {
    return state
  }
  const requirements = [...syncedReqs, ...addedReqs]
  const bigTasks = [
    ...state.bigTasks.filter((bt) => !droppedReqIds.has(bt.requirementId)),
    ...addedBigTasks
  ]
  const stagingCards =
    droppedReqIds.size > 0
      ? state.stagingCards.map((card) =>
          card.requirementId && droppedReqIds.has(card.requirementId)
            ? { ...card, requirementId: null }
            : card
        )
      : state.stagingCards
  const activeRequirementId =
    state.activeRequirementId && !droppedReqIds.has(state.activeRequirementId)
      ? state.activeRequirementId
      : (requirements[0]?.id ?? null)
  return {
    ...state,
    activeRequirementId,
    requirements,
    bigTasks,
    stagingCards
  }
}

export function findUnlinkedDashboardCards(
  state: OrchestrationBoardState,
  snapshot: DashboardSnapshot,
  requirement: RequirementItem | null
): DashboardCard[] {
  if (!requirement?.worktreeId) {
    return []
  }
  const boundTabIds = new Set(
    state.subtasks.flatMap((sub) => sub.runs.map((run) => run.tabId).filter(Boolean))
  )
  return snapshot.cards.filter(
    (card) => card.worktreeId === requirement.worktreeId && !boundTabIds.has(card.tabId)
  )
}
