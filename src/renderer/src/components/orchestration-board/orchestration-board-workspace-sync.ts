import type {
  DashboardCard,
  DashboardSnapshot
} from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import { archiveRequirementInState } from '../../../../shared/orchestration-board/orchestration-board-archive'
import { DEFAULT_ENGINE } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { isDashboardCardBoundToBoard } from '../../../../shared/orchestration-board/orchestration-session-projection'
import type { Worktree } from '../../../../shared/worktree/types'

export function extractPathFromWorktreeId(worktreeId: string | null): string | null {
  if (!worktreeId) {
    return null
  }
  const sep = worktreeId.indexOf('::')
  if (sep === -1) {
    return null
  }
  const candidate = worktreeId.slice(sep + 2).trim()
  return candidate.startsWith('/') || /^[A-Za-z]:[\\/]/.test(candidate) ? candidate : null
}

export function extractRepoIdFromWorktreeId(worktreeId: string | null): string | null {
  if (!worktreeId) {
    return null
  }
  const sep = worktreeId.indexOf('::')
  return sep > 0 ? worktreeId.slice(0, sep) : null
}

/** Sync Orca's active worktrees into board requirements without overwriting custom user names. */
export function syncWorkspacesIntoRequirements(
  state: OrchestrationBoardState,
  snapshot: DashboardSnapshot,
  excludedBotWorktreeIds: ReadonlySet<string> = new Set(),
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>> = {}
): OrchestrationBoardState {
  const hiddenSet = new Set(state.hiddenWorktreeIds ?? [])
  const liveWorkspaces = (snapshot.workspaces ?? []).filter(
    (ws) => !excludedBotWorktreeIds.has(ws.worktreeId) && !hiddenSet.has(ws.worktreeId)
  )
  const liveByWorktreeId = new Map(liveWorkspaces.map((ws) => [ws.worktreeId, ws]))
  const worktreeMetaById = new Map<string, Worktree>()
  for (const list of Object.values(worktreesByRepo)) {
    for (const wt of list) {
      worktreeMetaById.set(wt.id, wt)
    }
  }
  let changed = false

  const droppedReqIds = new Set<string>()
  const externallyRemovedReqIds: string[] = []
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
      if (hiddenSet.has(req.worktreeId)) {
        droppedReqIds.add(req.id)
        changed = true
        continue
      }
      const live = liveByWorktreeId.get(req.worktreeId)
      const wt = worktreeMetaById.get(req.worktreeId)
      const repoId = extractRepoIdFromWorktreeId(req.worktreeId)
      const repoLoaded = Boolean(repoId && Object.hasOwn(worktreesByRepo, repoId))
      if (!live && !wt && repoLoaded && (worktreesByRepo[repoId!]?.length ?? 0) > 0) {
        externallyRemovedReqIds.push(req.id)
        syncedReqs.push(req)
        continue
      }
      if (live || wt) {
        const liveName = (
          live?.worktreeName ||
          wt?.displayName ||
          live?.repoName ||
          req.name
        ).trim()
        const liveRepo = live?.repoName || req.repoName
        const liveBranch = wt?.branch || live?.worktreeName || req.branch
        const livePath = wt?.path || req.worktreePath || extractPathFromWorktreeId(req.worktreeId)
        const liveIsMain = wt?.isMainWorktree ?? req.isMainWorktree
        if (
          req.name !== liveName ||
          req.repoName !== liveRepo ||
          req.branch !== liveBranch ||
          req.worktreePath !== livePath ||
          req.isMainWorktree !== liveIsMain
        ) {
          changed = true
          syncedReqs.push({
            ...req,
            name: liveName,
            repoName: liveRepo,
            branch: liveBranch,
            worktreePath: livePath,
            ...(liveIsMain !== undefined ? { isMainWorktree: liveIsMain } : {})
          })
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
    const wt = worktreeMetaById.get(ws.worktreeId)
    const reqId = `req-${ws.worktreeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-12)}-${addedReqs.length}`
    const label = (ws.worktreeName || ws.repoName || '工作区').trim()
    addedReqs.push({
      id: reqId,
      name: label,
      worktreeId: ws.worktreeId,
      worktreePath: wt?.path ?? extractPathFromWorktreeId(ws.worktreeId),
      repoName: ws.repoName,
      branch: wt?.branch || ws.worktreeName,
      ...(wt?.isMainWorktree !== undefined ? { isMainWorktree: wt.isMainWorktree } : {}),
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
  if (!changed && externallyRemovedReqIds.length === 0) {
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
  let nextState: OrchestrationBoardState = {
    ...state,
    activeRequirementId,
    requirements,
    bigTasks,
    stagingCards
  }
  for (const reqId of externallyRemovedReqIds) {
    const removed = nextState.requirements.find((r) => r.id === reqId)
    if (!removed) {
      continue
    }
    nextState = archiveRequirementInState(nextState, {
      requirementId: reqId,
      reason: '检测到关联 Worktree 已在 Orca 外部移除，已自动归档快照',
      workspaceMeta: {
        workspaceKind: 'missing',
        baseRepoPath: null,
        worktreePath: removed.worktreePath ?? extractPathFromWorktreeId(removed.worktreeId),
        branch: removed.branch,
        diskRemoved: true
      },
      hideWorktreeId: false,
      now
    })
  }
  return nextState
}

export function findUnlinkedDashboardCards(
  state: OrchestrationBoardState,
  snapshot: DashboardSnapshot,
  requirement: RequirementItem | null
): DashboardCard[] {
  if (!requirement?.worktreeId) {
    return []
  }
  return snapshot.cards.filter(
    (card) =>
      card.worktreeId === requirement.worktreeId && !isDashboardCardBoundToBoard(state, card)
  )
}
