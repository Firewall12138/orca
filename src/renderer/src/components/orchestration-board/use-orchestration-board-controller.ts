import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useBots } from '@/lib/bot-catalog'
import { useBotListedWorktreeIdentities } from '@/components/bots/use-bot-listed-worktree-identities'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../../../shared/orchestration-board/orchestration-board-defaults'
import {
  absorbOrDiscardSubtask,
  acceptAllRecognizedStaging,
  completeSubtaskAndPromoteNext,
  mergeBigTasksWithArchive,
  mergeSubtasksWithArchive,
  normalizeQueueOrders,
  reorderBigTasks,
  restoreArchiveSnapshot
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type {
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  ProbeScriptItem,
  RichAttachment,
  StagingCard,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  completeSubtaskAction,
  createRequirementAction,
  intakeIntoBigTaskAction,
  triggerUrgentAction,
  updateSubtaskDetailsAction
} from './orchestration-board-actions'
import {
  addStagingCardAction,
  bindExternalWaitAction,
  deleteStagingCardAction,
  renameRequirementAction
} from './orchestration-board-staging-actions'
import {
  findUnlinkedDashboardCards,
  focusNativeSubtaskSession,
  syncWorkspacesIntoRequirements
} from './orchestration-board-launcher'

export function useOrchestrationBoardController(options?: { onMinimizeBoard?: () => void }) {
  const snapshot = useLiveDashboardSnapshot()
  const bots = useBots(true)
  const botListedIdentities = useBotListedWorktreeIdentities()
  const [state, setState] = useState<OrchestrationBoardState>(() =>
    createInitialOrchestrationBoardState()
  )
  const [loaded, setLoaded] = useState(false)
  const stateRef = useRef(state)
  stateRef.current = state

  const excludedBotWorktreeIds = useMemo(() => {
    const ids = new Set<string>(botListedIdentities)
    for (const bot of bots) {
      if (bot.folderWorkspaceId) {
        ids.add(folderWorkspaceKey(bot.folderWorkspaceId))
      }
    }
    return ids
  }, [botListedIdentities, bots])

  const commit = useCallback(async (next: OrchestrationBoardState) => {
    stateRef.current = next
    setState(next)
    const saved = await window.api.orchestrationBoard.replaceState(next)
    stateRef.current = saved
    setState(saved)
    return saved
  }, [])

  const mutate = useCallback(
    (updater: (prev: OrchestrationBoardState) => OrchestrationBoardState) => {
      const next = updater(stateRef.current)
      if (next === stateRef.current) {
        return Promise.resolve(next)
      }
      return commit(next)
    },
    [commit]
  )

  useEffect(() => {
    let cancelled = false
    void window.api.orchestrationBoard.getState().then((initial) => {
      if (cancelled) {
        return
      }
      stateRef.current = initial
      setState(initial)
      setLoaded(true)
    })
    const unsubscribe = window.api.orchestrationBoard.onStateChanged((next) => {
      stateRef.current = next
      setState(next)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!loaded) {
      return
    }
    const synced = syncWorkspacesIntoRequirements(
      stateRef.current,
      snapshot,
      excludedBotWorktreeIds
    )
    if (synced !== stateRef.current) {
      void commit(synced)
    }
  }, [commit, excludedBotWorktreeIds, loaded, snapshot])

  const activeRequirement = useMemo(
    () =>
      state.requirements.find((req) => req.id === state.activeRequirementId) ??
      state.requirements[0] ??
      null,
    [state.activeRequirementId, state.requirements]
  )

  const unlinkedCards = useMemo(
    () => findUnlinkedDashboardCards(state, snapshot, activeRequirement),
    [activeRequirement, snapshot, state]
  )

  const actionCtx = useMemo(
    () => ({ getState: () => stateRef.current, commit, mutate }),
    [commit, mutate]
  )

  const createRequirement = useCallback(
    (input: { name?: string; rawContext?: string }) => createRequirementAction(actionCtx, input),
    [actionCtx]
  )

  const renameRequirement = useCallback(
    (requirementId: string, nextName: string) =>
      renameRequirementAction(actionCtx, snapshot, requirementId, nextName),
    [actionCtx, snapshot]
  )

  const createBigTask = useCallback(
    async (requirementId: string, title: string, engine?: EngineSelection) => {
      const now = Date.now()
      const chosen = engine ?? DEFAULT_ENGINE
      await mutate((prev) => {
        const order = prev.bigTasks.filter((bt) => bt.requirementId === requirementId).length
        const bt: BigTaskItem = {
          id: `bt-${now.toString(36)}-${order}`,
          requirementId,
          title: title.trim().slice(0, 16) || '新大任务',
          topology: 'dag',
          defaultEngine: chosen,
          slots: [
            {
              id: `slot-${now.toString(36)}-1`,
              label: '主对话 #1',
              kind: 'persistent',
              busySubtaskId: null,
              sessionId: null,
              tabId: null,
              engine: chosen,
              lastUsedAt: now
            }
          ],
          pinnedFacts: [],
          order,
          createdAt: now,
          updatedAt: now
        }
        return { ...prev, bigTasks: [...prev.bigTasks, bt] }
      })
    },
    [mutate]
  )

  const intakeIntoBigTask = useCallback(
    (input: Parameters<typeof intakeIntoBigTaskAction>[1]) =>
      intakeIntoBigTaskAction(actionCtx, input),
    [actionCtx]
  )

  const triggerUrgent = useCallback(
    (input: Parameters<typeof triggerUrgentAction>[1]) => triggerUrgentAction(actionCtx, input),
    [actionCtx]
  )

  const completeSubtask = useCallback(
    (subtaskId: string, summary?: string) => completeSubtaskAction(actionCtx, subtaskId, summary),
    [actionCtx]
  )

  const updateSubtaskDetails = useCallback(
    (
      subtaskId: string,
      patch: { title?: string; notes?: string; engine?: EngineSelection; handoffNote?: string }
    ) => updateSubtaskDetailsAction(actionCtx, subtaskId, patch),
    [actionCtx]
  )

  const addStagingCard = useCallback(
    (input: {
      text: string
      attachments?: RichAttachment[]
      source?: StagingCard['source']
      requirementId?: string | null
    }) => addStagingCardAction(actionCtx, input),
    [actionCtx]
  )

  const openSubtaskSession = useCallback(
    (subtask: SubtaskItem) => {
      const req = stateRef.current.requirements.find((r) => r.id === subtask.requirementId) ?? null
      const latestRun =
        subtask.runs.find((r) => r.id === subtask.activeRunId) ?? subtask.runs.at(-1)
      const slot = stateRef.current.bigTasks
        .find((b) => b.id === subtask.bigTaskId)
        ?.slots.find((s) => s.id === subtask.slotId)
      focusNativeSubtaskSession({
        worktreeId: req?.worktreeId ?? null,
        tabId: latestRun?.tabId ?? slot?.tabId ?? null,
        sessionId: latestRun?.sessionId ?? slot?.sessionId ?? null,
        snapshot,
        onAfterReveal: options?.onMinimizeBoard
      })
    },
    [options?.onMinimizeBoard, snapshot]
  )

  return {
    state,
    loaded,
    snapshot,
    activeRequirement,
    unlinkedCards,
    mutate,
    commit,
    createRequirement,
    renameRequirement,
    createBigTask,
    intakeIntoBigTask,
    triggerUrgent,
    completeSubtask,
    updateSubtaskDetails,
    addStagingCard,
    openSubtaskSession,
    moveSubtaskStatus: (subtaskId: string, status: SubtaskStatus) =>
      mutate((prev) => {
        const target = prev.subtasks.find((s) => s.id === subtaskId)
        if (!target) {
          return prev
        }
        if (status === 'done') {
          return completeSubtaskAndPromoteNext(prev, subtaskId).state
        }
        return {
          ...prev,
          subtasks: normalizeQueueOrders(
            prev.subtasks.map((s) =>
              s.id === subtaskId ? { ...s, status, updatedAt: Date.now() } : s
            ),
            target.bigTaskId
          )
        }
      }),
    reorderBigTask: (sourceId: string, targetId: string, placement: 'before' | 'after') =>
      mutate((prev) => reorderBigTasks(prev, sourceId, targetId, placement)),
    mergeBigTasks: (input: {
      sourceId: string
      targetId: string
      reason?: string
      attachments?: RichAttachment[]
    }) => mutate((prev) => mergeBigTasksWithArchive(prev, input)),
    mergeSubtasks: (input: {
      sourceId: string
      targetId: string
      reason?: string
      attachments?: RichAttachment[]
    }) => mutate((prev) => mergeSubtasksWithArchive(prev, input)),
    absorbOrDiscard: (input: {
      subtaskId: string
      mode: 'absorb' | 'delete'
      targetBigTaskId?: string
      reason?: string
      attachments?: RichAttachment[]
    }) => mutate((prev) => absorbOrDiscardSubtask(prev, input)),
    restoreArchive: (archiveId: string) =>
      mutate((prev) => restoreArchiveSnapshot(prev, archiveId)),
    acceptAllRecognized: async () => {
      const { state: next, movedCount } = acceptAllRecognizedStaging(stateRef.current)
      await commit(next)
      if (movedCount > 0) {
        toast.success(`已一键分配 ${movedCount} 张已识别卡片`)
      }
    },
    addProbeScript: (script: Omit<ProbeScriptItem, 'id'>) =>
      mutate((prev) => ({
        ...prev,
        probeScripts: [...prev.probeScripts, { ...script, id: `probe-${Date.now().toString(36)}` }]
      })),
    deleteStagingCard: (cardId: string) => deleteStagingCardAction(actionCtx, cardId),
    bindExternalWait: (input: Parameters<typeof bindExternalWaitAction>[1]) =>
      bindExternalWaitAction(actionCtx, input)
  }
}
