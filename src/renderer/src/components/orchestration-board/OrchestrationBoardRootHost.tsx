import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { useAppStore } from '@/store/index'
import { bindRelayActions, publishBoardRelays } from '@/lib/agent-session/board-relay-bridge'
import { projectSessionRelays } from '../../../../shared/orchestration-board/orchestration-relay-projection'
import { dispatchInboxInputByConfig } from './orchestration-board-bot-dispatch'
import type {
  RequirementItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { GlobalInboxDock } from './GlobalInboxDock'
import { OrchestrationBoardFloatingTrigger } from './OrchestrationBoardFloatingTrigger'
import { OrchestrationBoardSecondaryDialogs } from './OrchestrationBoardSecondaryDialogs'
import { buildBoardDragConfirmHandlers } from './orchestration-board-confirm-handlers'
import {
  handleOrchestrationGlobalShortcut,
  OPEN_ORCHESTRATION_INBOX_EVENT,
  registerOrchestrationOverlayCloseHandler,
  TOGGLE_ORCHESTRATION_BOARD_EVENT,
  TOGGLE_ORCHESTRATION_INBOX_EVENT
} from './orchestration-board-events'
import { OrchestrationWorkbenchPanel } from './OrchestrationWorkbenchPanel'
import { RichConfirmDialog, type RichConfirmRequest } from './RichConfirmDialog'
import { SubtaskInspectorDialog } from './SubtaskInspectorDialog'
import { useOrchestrationBoardController } from './use-orchestration-board-controller'

export function OrchestrationBoardRootHost(): React.JSX.Element {
  const [boardOpen, setBoardOpen] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [topSurface, setTopSurface] = useState<'board' | 'inbox'>('board')
  const [maximized, setMaximized] = useState(false)
  const [selectedBigTaskId, setSelectedBigTaskId] = useState<string | null>(null)
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string | null>(null)
  const [confirmReq, setConfirmReq] = useState<RichConfirmRequest | null>(null)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [waitsOpen, setWaitsOpen] = useState(false)
  const [mergeAdvisorOpen, setMergeAdvisorOpen] = useState(false)
  const [bindingWaitSubtask, setBindingWaitSubtask] = useState<SubtaskItem | null>(null)
  const [managingRequirement, setManagingRequirement] = useState<RequirementItem | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const overlayStateRef = useRef({ boardOpen, inboxOpen, topSurface, selectedBigTaskId })
  useLayoutEffect(() => {
    overlayStateRef.current = { boardOpen, inboxOpen, topSurface, selectedBigTaskId }
  }, [boardOpen, inboxOpen, topSurface, selectedBigTaskId])
  const notifiedMemoryJobRef = useRef<string | null>(null)

  const ctrl = useOrchestrationBoardController({
    onMinimizeBoard: () => {
      setSelectedSubtaskId(null)
      setBoardOpen(false)
      setInboxOpen(false)
    }
  })

  useEffect(() => {
    const toggleBoard = () => {
      const next = !overlayStateRef.current.boardOpen
      setBoardOpen(next)
      if (next) {
        setTopSurface('board')
      }
    }
    const toggleInbox = () => {
      const next = !overlayStateRef.current.inboxOpen
      setInboxOpen(next)
      if (next) {
        setTopSurface('inbox')
      }
    }
    const openInbox = () => {
      setInboxOpen(true)
      setTopSurface('inbox')
    }
    const closeTopmost = (): boolean => {
      const cur = overlayStateRef.current
      if (!cur.boardOpen && !cur.inboxOpen) {
        return false
      }
      if (cur.inboxOpen && (!cur.boardOpen || cur.topSurface === 'inbox')) {
        setInboxOpen(false)
        return true
      }
      if (cur.boardOpen && cur.selectedBigTaskId) {
        setSelectedBigTaskId(null)
        return true
      }
      if (cur.boardOpen) {
        setBoardOpen(false)
        return true
      }
      return false
    }
    const onAppKeyDown = (event: KeyboardEvent) => {
      if (
        handleOrchestrationGlobalShortcut(
          event,
          shortcutPlatform,
          useAppStore.getState().keybindings,
          isModalBackdropShown()
        )
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    registerOrchestrationOverlayCloseHandler(closeTopmost)
    addAppKeyListener('keydown', onAppKeyDown, { first: true })
    window.addEventListener(TOGGLE_ORCHESTRATION_BOARD_EVENT, toggleBoard)
    window.addEventListener(OPEN_ORCHESTRATION_INBOX_EVENT, openInbox)
    window.addEventListener(TOGGLE_ORCHESTRATION_INBOX_EVENT, toggleInbox)
    const unsubscribeOpenBoard = window.api.orchestrationBoard.onOpenMainBoard(() => {
      setBoardOpen(true)
      setTopSurface('board')
    })
    const unsubscribeToggleBoard = window.api.orchestrationBoard.onToggleBoard(toggleBoard)
    const unsubscribeToggleInbox = window.api.orchestrationBoard.onToggleInbox(toggleInbox)
    const unsubscribeMemoryJob = window.api.orchestrationBoard.onMemoryJobChanged(({ job }) => {
      if (job.running || !job.id || notifiedMemoryJobRef.current === job.id) {
        return
      }
      notifiedMemoryJobRef.current = job.id
      if (job.ok) {
        toast.success(job.message || 'Basic Memory 向量索引重建完成')
      } else {
        toast.error(job.message || 'Basic Memory 向量索引重建失败')
      }
    })
    return () => {
      registerOrchestrationOverlayCloseHandler(null)
      removeAppKeyListener('keydown', onAppKeyDown)
      window.removeEventListener(TOGGLE_ORCHESTRATION_BOARD_EVENT, toggleBoard)
      window.removeEventListener(OPEN_ORCHESTRATION_INBOX_EVENT, openInbox)
      window.removeEventListener(TOGGLE_ORCHESTRATION_INBOX_EVENT, toggleInbox)
      unsubscribeOpenBoard()
      unsubscribeToggleBoard()
      unsubscribeToggleInbox()
      unsubscribeMemoryJob()
    }
  }, [])

  const dragHandlers = buildBoardDragConfirmHandlers(ctrl, setConfirmReq)
  useLayoutEffect(() => {
    publishBoardRelays(projectSessionRelays(ctrl.state))
  }, [ctrl.state])
  useLayoutEffect(() => () => publishBoardRelays(new Map()), [])
  useLayoutEffect(
    () =>
      bindRelayActions((action) => {
        const sub = ctrl.getState().subtasks.find((item) => item.id === action.taskId)
        if (
          !sub ||
          sub.status === 'done' ||
          (action.type === 'urgent' &&
            (action.instructionId
              ? !sub.pendingInstructions?.some((entry) => entry.id === action.instructionId)
              : sub.status !== 'waiting'))
        ) {
          toast.info('这条接力已变更，请重新查看队列')
          return
        }
        if (action.type === 'add') {
          dragHandlers.requestQueueAfterSubtask(sub)
        } else if (action.type === 'urgent_native') {
          dragHandlers.requestUrgentNativeMessage(sub, action)
        } else {
          dragHandlers.requestUrgentSubtask(sub, action.instructionId)
        }
      }),
    [ctrl, dragHandlers]
  )
  const selectedSubtask = ctrl.state.subtasks.find((s) => s.id === selectedSubtaskId) ?? null
  const selectedBigTask = selectedSubtask
    ? ctrl.state.bigTasks.find((b) => b.id === selectedSubtask.bigTaskId)
    : undefined
  const selectedWait = selectedSubtask
    ? ctrl.state.externalWaits.find((w) => w.subtaskId === selectedSubtask.id)
    : undefined
  const startSubtaskOnIdleOrUrgent = async (subtask: SubtaskItem, extraNote?: string) => {
    const res = await ctrl.moveSubtaskStatus(subtask.id, 'running', extraNote)
    if (res.needsUrgentFallback) {
      dragHandlers.requestUrgentSubtask(subtask)
    }
  }
  const attentionCount =
    ctrl.state.subtasks.filter((sub) => sub.status === 'awaiting_reply' || sub.status === 'blocked')
      .length + ctrl.state.stagingCards.filter((card) => card.requirementId === null).length

  return (
    <>
      {ctrl.state.floatingTriggersEnabled !== false ? (
        <OrchestrationBoardFloatingTrigger
          open={boardOpen}
          attentionCount={attentionCount}
          onToggle={() => setBoardOpen((prev) => !prev)}
        />
      ) : null}

      <OrchestrationWorkbenchPanel
        open={boardOpen}
        state={ctrl.state}
        activeRequirement={ctrl.activeRequirement}
        selectedBigTaskId={selectedBigTaskId}
        unlinkedCards={ctrl.unlinkedCards}
        maximized={maximized}
        elevated={topSurface === 'board'}
        onFocusSurface={() => setTopSurface('board')}
        onToggleMaximized={() => setMaximized((prev) => !prev)}
        onClose={() => setBoardOpen(false)}
        onViewModeChange={(viewMode) => {
          if (viewMode === 'focus') {
            setSelectedBigTaskId(null)
          }
          void ctrl.mutate((prev) => ({ ...prev, viewMode }))
        }}
        onAutoAdvanceQueueChange={(autoAdvanceQueue) =>
          void ctrl.mutate((prev) => ({ ...prev, autoAdvanceQueue }))
        }
        onSelectRequirement={(activeRequirementId) =>
          void ctrl.mutate((prev) => ({
            ...prev,
            activeRequirementId,
            requirements: prev.requirements.map((req) =>
              req.id === activeRequirementId ? { ...req, lastActiveAt: Date.now() } : req
            )
          }))
        }
        onCreateRequirement={ctrl.createRequirement}
        onRenameRequirement={ctrl.renameRequirement}
        onManageRequirement={setManagingRequirement}
        onCreateBigTask={(reqId, title) => ctrl.createBigTask(reqId, title)}
        onSelectBigTask={setSelectedBigTaskId}
        onUpdateBigTaskDetails={ctrl.updateBigTaskDetails}
        onQuickAddSubtask={dragHandlers.requestQuickAddSubtask}
        onSelectSubtask={(sub) => setSelectedSubtaskId(sub.id)}
        onOpenSession={ctrl.openSubtaskSession}
        activities={ctrl.activities}
        onCompleteSubtask={(id) => ctrl.completeSubtask(id)}
        onStartSubtask={(sub) => void startSubtaskOnIdleOrUrgent(sub)}
        onTriggerUrgent={dragHandlers.requestUrgentSubtask}
        onQueueAfterSubtask={dragHandlers.requestQueueAfterSubtask}
        onMoveSubtaskToColumn={(subtaskId, bigTaskId, status) => {
          const found = ctrl.state.subtasks.find((s) => s.id === subtaskId)
          if (!found) {
            return
          }
          if (found.bigTaskId !== bigTaskId) {
            void ctrl.moveSubtaskAcrossBigTask(subtaskId, bigTaskId, status).then((res) => {
              if (res.needsUrgentFallback) {
                const moved = ctrl.state.subtasks.find((s) => s.id === subtaskId)
                if (moved) {
                  dragHandlers.requestUrgentSubtask(moved)
                }
              }
            })
            return
          }
          void ctrl.moveSubtaskStatus(subtaskId, status).then((res) => {
            if (res.needsUrgentFallback) {
              dragHandlers.requestUrgentSubtask(found)
            }
          })
        }}
        onDropBigTask={dragHandlers.handleDropBigTask}
        onDropSubtaskOnBigTask={dragHandlers.handleDropSubtaskOnBigTask}
        onDropSubtaskOnSubtask={dragHandlers.handleDropSubtaskOnSubtask}
        onDropStagingOnBigTask={dragHandlers.handleDropStagingOnBigTask}
        onDropStagingOnSubtask={dragHandlers.handleDropStagingOnSubtask}
        onDropSubtaskOnTrash={dragHandlers.handleDropSubtaskOnTrash}
        onAdoptUnlinkedCard={ctrl.adoptUnlinkedCard}
        onOpenMergeSuggestions={() => setMergeAdvisorOpen(true)}
        onOpenWaits={() => {
          setBindingWaitSubtask(null)
          setWaitsOpen(true)
        }}
        onOpenArchive={() => setArchiveOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleInbox={() => setInboxOpen((prev) => !prev)}
      />
      <GlobalInboxDock
        open={inboxOpen}
        boardOpen={boardOpen}
        elevated={topSurface === 'inbox'}
        onFocusSurface={() => setTopSurface('inbox')}
        onOpenChange={(next) => {
          setInboxOpen(next)
          if (next) {
            setTopSurface('inbox')
          }
        }}
        state={ctrl.state}
        onAddCard={ctrl.addStagingCard}
        onDispatchTextToMiku={(payload) =>
          dispatchInboxInputByConfig(ctrl.state, payload, ctrl.dispatchToMiku)
        }
        onAssignCard={async (cardId, requirementId) => {
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards.map((c) =>
              c.id === cardId
                ? {
                    ...c,
                    requirementId,
                    classifying: requirementId === null && !c.suggestion ? true : c.classifying
                  }
                : c
            )
          }))
        }}
        onReclassifyCard={async (cardId) => {
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards.map((c) =>
              c.id === cardId ? { ...c, suggestion: null, classifying: true } : c
            )
          }))
        }}
        onDispatchCard={async (card, requirementId) => {
          await ctrl.dispatchToMiku({
            title: card.title,
            text: card.body,
            attachments: card.attachments,
            source: card.source,
            feishuOrigin: card.feishuOrigin,
            stagingCardId: card.id,
            preferredRequirementId: requirementId ?? card.requirementId
          })
        }}
        onAcceptAllRecognized={ctrl.acceptAllRecognized}
        onDropCardOnMiku={dragHandlers.handleDropCardOnMiku}
        onDropCardOnCard={dragHandlers.handleMergeStagingCards}
        onCreateReqFromCard={async (card) => {
          await ctrl.createRequirement({
            rawContext: `${card.title}\n${card.body}`,
            stagingCard: card
          })
        }}
        onDeleteCard={ctrl.deleteStagingCard}
        onToggleOutsideCapture={async (enabled) => {
          await window.api.orchestrationBoard.setOutsideCapture(enabled)
        }}
      />
      <SubtaskInspectorDialog
        subtask={selectedSubtask}
        bigTaskTitle={selectedBigTask?.title ?? '大任务'}
        externalWait={selectedWait}
        catalog={ctrl.state.agentCatalog}
        agentPreferences={ctrl.state.agentPreferences}
        onClose={() => setSelectedSubtaskId(null)}
        onSave={ctrl.updateSubtaskDetails}
        onOpenSession={ctrl.openSubtaskSession}
        onStartSubtask={startSubtaskOnIdleOrUrgent}
        onComplete={(id) => ctrl.completeSubtask(id)}
        onRequestUrgent={dragHandlers.requestUrgentSubtask}
        onBindExternalWait={(sub) => {
          setBindingWaitSubtask(sub)
          setWaitsOpen(true)
        }}
        onReplyFeishu={async (sub, text) => {
          if (!sub.feishuOrigin) {
            return
          }
          const res = await window.api.orchestrationBoard.feishuReply({
            origin: sub.feishuOrigin,
            text
          })
          if (!res.ok) {
            throw new Error('飞书回执未送达')
          }
          toast.success('已回复飞书原消息')
        }}
      />
      <RichConfirmDialog
        request={confirmReq}
        catalog={ctrl.state.agentCatalog}
        agentPreferences={ctrl.state.agentPreferences}
        onClose={() => setConfirmReq(null)}
      />
      <OrchestrationBoardSecondaryDialogs
        ctrl={ctrl}
        archiveOpen={archiveOpen}
        onCloseArchive={() => setArchiveOpen(false)}
        managingRequirement={managingRequirement}
        onCloseManagingRequirement={() => setManagingRequirement(null)}
        waitsOpen={waitsOpen}
        bindingWaitSubtask={bindingWaitSubtask}
        onCloseWaits={() => {
          setWaitsOpen(false)
          setBindingWaitSubtask(null)
        }}
        onClearBindingWait={() => setBindingWaitSubtask(null)}
        settingsOpen={settingsOpen}
        onCloseSettings={() => setSettingsOpen(false)}
        mergeAdvisorOpen={mergeAdvisorOpen}
        onCloseMergeAdvisor={() => setMergeAdvisorOpen(false)}
      />
    </>
  )
}
