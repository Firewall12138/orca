import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useBots } from '@/lib/bot-catalog'
import { useBotHiddenWorktreeIdentities } from '@/components/bots/use-bot-listed-worktree-identities'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { createInitialOrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-defaults'
import {
  acceptAllRecognizedStaging,
  reorderBigTasks
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import type {
  EngineSelection,
  OrchestrationBoardState,
  ProbeScriptItem,
  RichAttachment,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import {
  completeSubtaskAction,
  createRequirementAction,
  intakeIntoBigTaskAction,
  triggerUrgentAction,
  updateSubtaskDetailsAction
} from './orchestration-board-actions'
import {
  createBigTaskAction,
  mergeBigTasksAction,
  openBoardSubtaskSession,
  updateBigTaskDetailsAction,
  type BigTaskDetailsPatch
} from './orchestration-board-bigtask-actions'
import {
  adoptUnlinkedCardAction,
  dispatchToMikuAction
} from './orchestration-board-dispatch-actions'
import {
  archiveOrDeleteRequirementAction,
  mergeRequirementsWorkspaceAction,
  restoreArchiveWithReopenAction
} from './orchestration-board-lifecycle-actions'
import { publishBoardHiddenWorktreeIds } from './board-hidden-worktrees'
import { publishBoardHiddenBots } from './board-hidden-bots'
import {
  absorbOrDiscardWithPromoteAction,
  mergeSubtasksWithPromoteAction,
  moveSubtaskAcrossBigTaskAction,
  moveSubtaskStatusAction
} from './orchestration-board-transition-actions'
import {
  addStagingCardAction,
  bindExternalWaitAction,
  deleteStagingCardAction,
  removeExternalWaitAction,
  renameRequirementAction
} from './orchestration-board-staging-actions'
import { findUnlinkedDashboardCards } from './orchestration-board-workspace-sync'
import { useOrchestrationSessionSync } from './use-orchestration-session-sync'
import { createBoardActionContext } from './orchestration-board-commits'

export function useOrchestrationBoardController(options?: { onMinimizeBoard?: () => void }) {
  const snapshot = useLiveDashboardSnapshot()
  const bots = useBots(true)
  const botListedIdentities = useBotHiddenWorktreeIdentities()
  const [state, setState] = useState<OrchestrationBoardState>(() =>
    createInitialOrchestrationBoardState()
  )
  const [loaded, setLoaded] = useState(false)
  const stateRef = useRef(state)
  const dispatchedRunIdsRef = useRef<Set<string>>(new Set())

  const excludedBotWorktreeIds = useMemo(() => {
    const ids = new Set<string>(botListedIdentities)
    for (const bot of bots) {
      if (bot.folderWorkspaceId) {
        ids.add(folderWorkspaceKey(bot.folderWorkspaceId))
      }
    }
    return ids
  }, [botListedIdentities, bots])

  const applyLocalState = useCallback((next: OrchestrationBoardState) => {
    if ((next.revision ?? 0) < (stateRef.current.revision ?? 0)) {
      return
    }
    stateRef.current = next
    setState(next)
    publishBoardHiddenWorktreeIds(next.hiddenWorktreeIds)
    publishBoardHiddenBots(next.botConfig)
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.api.orchestrationBoard.getState().then((initial) => {
      if (cancelled) {
        return
      }
      applyLocalState(initial)
      setLoaded(true)
    })
    const unsubscribe = window.api.orchestrationBoard.onStateChanged(applyLocalState)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [applyLocalState])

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

  const getState = useCallback(() => stateRef.current, [])
  const actionCtx = useMemo(
    () => createBoardActionContext(getState, applyLocalState),
    [getState, applyLocalState]
  )
  const { commit, mutate } = actionCtx

  const activities = useOrchestrationSessionSync({
    loaded,
    snapshot,
    excludedBotWorktreeIds,
    stateRef,
    state,
    actionCtx,
    dispatchedRunIdsRef
  })

  const createRequirement = useCallback(
    (input: Parameters<typeof createRequirementAction>[1]) =>
      createRequirementAction(actionCtx, input),
    [actionCtx]
  )

  const renameRequirement = useCallback(
    (requirementId: string, nextName: string) =>
      renameRequirementAction(actionCtx, snapshot, requirementId, nextName),
    [actionCtx, snapshot]
  )

  const createBigTask = useCallback(
    (requirementId: string, title: string, engine?: EngineSelection) =>
      createBigTaskAction(actionCtx, requirementId, title, engine),
    [actionCtx]
  )

  const intakeIntoBigTask = useCallback(
    (input: Parameters<typeof intakeIntoBigTaskAction>[1]) =>
      intakeIntoBigTaskAction(actionCtx, input, dispatchedRunIdsRef.current),
    [actionCtx]
  )

  const triggerUrgent = useCallback(
    (input: Parameters<typeof triggerUrgentAction>[1]) =>
      triggerUrgentAction(actionCtx, input, dispatchedRunIdsRef.current),
    [actionCtx]
  )

  const completeSubtask = useCallback(
    (subtaskId: string, summary?: string) =>
      completeSubtaskAction(actionCtx, subtaskId, summary, dispatchedRunIdsRef.current),
    [actionCtx]
  )

  const adoptUnlinkedCard = useCallback(
    (card: DashboardCard, bigTaskId: string) => adoptUnlinkedCardAction(actionCtx, card, bigTaskId),
    [actionCtx]
  )

  const dispatchToMiku = useCallback(
    (input: Parameters<typeof dispatchToMikuAction>[1]) =>
      dispatchToMikuAction(actionCtx, input, dispatchedRunIdsRef.current),
    [actionCtx]
  )

  const updateSubtaskDetails = useCallback(
    (subtaskId: string, patch: Parameters<typeof updateSubtaskDetailsAction>[2]) =>
      updateSubtaskDetailsAction(actionCtx, subtaskId, patch),
    [actionCtx]
  )

  const updateBigTaskDetails = useCallback(
    (bigTaskId: string, patch: BigTaskDetailsPatch) =>
      updateBigTaskDetailsAction(actionCtx, bigTaskId, patch),
    [actionCtx]
  )

  const addStagingCard = useCallback(
    (input: Parameters<typeof addStagingCardAction>[1]) => addStagingCardAction(actionCtx, input),
    [actionCtx]
  )

  const openSubtaskSession = useCallback(
    (subtask: SubtaskItem) =>
      openBoardSubtaskSession({
        state: stateRef.current,
        subtask,
        snapshot,
        onAfterReveal: options?.onMinimizeBoard
      }),
    [options?.onMinimizeBoard, snapshot]
  )

  return {
    state,
    activities,
    getState: actionCtx.getState,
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
    adoptUnlinkedCard,
    dispatchToMiku,
    updateSubtaskDetails,
    updateBigTaskDetails,
    addStagingCard,
    openSubtaskSession,
    moveSubtaskStatus: (subtaskId: string, status: SubtaskStatus, extraNote?: string) =>
      moveSubtaskStatusAction(actionCtx, subtaskId, status, extraNote, dispatchedRunIdsRef.current),
    moveSubtaskAcrossBigTask: (subtaskId: string, targetBigTaskId: string, status: SubtaskStatus) =>
      moveSubtaskAcrossBigTaskAction(
        actionCtx,
        subtaskId,
        targetBigTaskId,
        status,
        dispatchedRunIdsRef.current
      ),
    reorderBigTask: (sourceId: string, targetId: string, placement: 'before' | 'after') =>
      mutate((prev) => reorderBigTasks(prev, sourceId, targetId, placement)),
    mergeBigTasks: (input: {
      sourceId: string
      targetId: string
      reason?: string
      attachments?: RichAttachment[]
    }) => mergeBigTasksAction(actionCtx, input),
    mergeSubtasks: (input: {
      sourceId: string
      targetId: string
      reason?: string
      attachments?: RichAttachment[]
    }) => mergeSubtasksWithPromoteAction(actionCtx, input, dispatchedRunIdsRef.current),
    absorbOrDiscard: (input: {
      subtaskId: string
      mode: 'absorb' | 'delete'
      targetBigTaskId?: string
      reason?: string
      attachments?: RichAttachment[]
    }) => absorbOrDiscardWithPromoteAction(actionCtx, input, dispatchedRunIdsRef.current),
    restoreArchive: (archiveId: string) =>
      restoreArchiveWithReopenAction(actionCtx, applyLocalState, archiveId),
    archiveOrDeleteRequirement: (input: Parameters<typeof archiveOrDeleteRequirementAction>[1]) =>
      archiveOrDeleteRequirementAction(applyLocalState, input),
    mergeRequirementsWorkspace: (input: Parameters<typeof mergeRequirementsWorkspaceAction>[1]) =>
      mergeRequirementsWorkspaceAction(applyLocalState, input),
    acceptAllRecognized: async () => {
      const { state: next, movedCount } = acceptAllRecognizedStaging(stateRef.current)
      await commit(next)
      if (movedCount > 0) {
        toast.success(`已分拣 ${movedCount} 张卡片到对应需求，点卡片「派给 Miku 开工」即可启动`)
      }
    },
    addProbeScript: (script: Omit<ProbeScriptItem, 'id'>) =>
      mutate((prev) => ({
        ...prev,
        probeScripts: [...prev.probeScripts, { ...script, id: `probe-${Date.now().toString(36)}` }]
      })),
    deleteStagingCard: (cardId: string) => deleteStagingCardAction(actionCtx, cardId),
    bindExternalWait: (input: Parameters<typeof bindExternalWaitAction>[1]) =>
      bindExternalWaitAction(actionCtx, input),
    removeExternalWait: (waitId: string, nextStatus: SubtaskStatus | 'keep') =>
      removeExternalWaitAction(actionCtx, { waitId, nextStatus }, dispatchedRunIdsRef.current)
  }
}
