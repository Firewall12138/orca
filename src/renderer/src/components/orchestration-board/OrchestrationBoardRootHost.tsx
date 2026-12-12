import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { useAppStore } from '@/store/index'
import type { SubtaskItem } from '../../../../shared/orchestration-board/orchestration-board-types'
import { ArchiveVaultDialog } from './ArchiveVaultDialog'
import { ExternalWaitDialog } from './ExternalWaitDialog'
import { FeishuSettingsDialog } from './FeishuSettingsDialog'
import { GlobalInboxDock } from './GlobalInboxDock'
import { OrchestrationBoardFloatingTrigger } from './OrchestrationBoardFloatingTrigger'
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
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string | null>(null)
  const [confirmReq, setConfirmReq] = useState<RichConfirmRequest | null>(null)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [waitsOpen, setWaitsOpen] = useState(false)
  const [bindingWaitSubtask, setBindingWaitSubtask] = useState<SubtaskItem | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const overlayStateRef = useRef({ boardOpen, inboxOpen, topSurface })
  overlayStateRef.current = { boardOpen, inboxOpen, topSurface }
  const notifiedMemoryJobRef = useRef<string | null>(null)

  const ctrl = useOrchestrationBoardController({
    onMinimizeBoard: () => setBoardOpen(false)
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
  const selectedSubtask = ctrl.state.subtasks.find((s) => s.id === selectedSubtaskId) ?? null
  const selectedBigTask = selectedSubtask
    ? ctrl.state.bigTasks.find((b) => b.id === selectedSubtask.bigTaskId)
    : undefined
  const selectedWait = selectedSubtask
    ? ctrl.state.externalWaits.find((w) => w.subtaskId === selectedSubtask.id)
    : undefined
  const attentionCount =
    ctrl.state.subtasks.filter((sub) => sub.status === 'awaiting_reply' || sub.status === 'blocked')
      .length + ctrl.state.stagingCards.filter((card) => card.requirementId === null).length

  return (
    <>
      <OrchestrationBoardFloatingTrigger
        open={boardOpen}
        attentionCount={attentionCount}
        onToggle={() => setBoardOpen((prev) => !prev)}
      />

      <OrchestrationWorkbenchPanel
        open={boardOpen}
        state={ctrl.state}
        activeRequirement={ctrl.activeRequirement}
        unlinkedCards={ctrl.unlinkedCards}
        maximized={maximized}
        elevated={topSurface === 'board'}
        onFocusSurface={() => setTopSurface('board')}
        onToggleMaximized={() => setMaximized((prev) => !prev)}
        onClose={() => setBoardOpen(false)}
        onViewModeChange={(viewMode) => void ctrl.mutate((prev) => ({ ...prev, viewMode }))}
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
        onCreateBigTask={(reqId, title) => ctrl.createBigTask(reqId, title)}
        onRenameBigTask={(bigTaskId, title) =>
          void ctrl.mutate((prev) => ({
            ...prev,
            bigTasks: prev.bigTasks.map((bt) =>
              bt.id === bigTaskId ? { ...bt, title, updatedAt: Date.now() } : bt
            )
          }))
        }
        onQuickAddSubtask={dragHandlers.requestQuickAddSubtask}
        onSelectSubtask={(sub) => setSelectedSubtaskId(sub.id)}
        onOpenSession={ctrl.openSubtaskSession}
        onCompleteSubtask={(id) => ctrl.completeSubtask(id)}
        onTriggerUrgent={dragHandlers.requestUrgentSubtask}
        onMoveSubtaskToColumn={(subtaskId, bigTaskId, status) => {
          const found = ctrl.state.subtasks.find((s) => s.id === subtaskId)
          if (!found) {
            return
          }
          if (found.status === 'waiting' && status === 'running') {
            dragHandlers.requestUrgentSubtask(found)
            return
          }
          if (found.bigTaskId !== bigTaskId) {
            void ctrl.mutate((prev) => ({
              ...prev,
              subtasks: prev.subtasks.map((s) =>
                s.id === subtaskId ? { ...s, bigTaskId, status, updatedAt: Date.now() } : s
              )
            }))
            return
          }
          void ctrl.moveSubtaskStatus(subtaskId, status)
        }}
        onDropBigTask={dragHandlers.handleDropBigTask}
        onDropSubtaskOnBigTask={dragHandlers.handleDropSubtaskOnBigTask}
        onDropSubtaskOnSubtask={dragHandlers.handleDropSubtaskOnSubtask}
        onDropStagingOnBigTask={dragHandlers.handleDropStagingOnBigTask}
        onDropStagingOnSubtask={dragHandlers.handleDropStagingOnSubtask}
        onDropSubtaskOnTrash={dragHandlers.handleDropSubtaskOnTrash}
        onAdoptUnlinkedCard={async (card, bigTaskId) => {
          await ctrl.intakeIntoBigTask({
            bigTaskId,
            title: (card.conversationName || card.task || '活跃会话').slice(0, 26),
            notes: `收编自 Orca 会话 (${card.repoName} / ${card.worktreeName})`
          })
        }}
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
        onDispatchTextToMiku={async ({ text, attachments }) => {
          const activeBt =
            ctrl.state.bigTasks.find((b) => b.requirementId === ctrl.activeRequirement?.id) ??
            ctrl.state.bigTasks[0]
          if (!activeBt) {
            await ctrl.createRequirement({ rawContext: text })
            return
          }
          await ctrl.intakeIntoBigTask({
            bigTaskId: activeBt.id,
            title: (text.split('\n')[0] || 'Miku 派发任务').slice(0, 26),
            notes: text,
            attachments
          })
        }}
        onAssignCard={async (cardId, requirementId) => {
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards.map((c) =>
              c.id === cardId ? { ...c, requirementId } : c
            )
          }))
        }}
        onAcceptAllRecognized={ctrl.acceptAllRecognized}
        onDropCardOnMiku={dragHandlers.handleDropCardOnMiku}
        onDropCardOnCard={dragHandlers.handleMergeStagingCards}
        onCreateReqFromCard={async (card) => {
          await ctrl.createRequirement({ rawContext: `${card.title}\n${card.body}` })
          await ctrl.mutate((prev) => ({
            ...prev,
            stagingCards: prev.stagingCards.filter((c) => c.id !== card.id)
          }))
        }}
        onDeleteCard={ctrl.deleteStagingCard}
        onToggleOutsideCapture={async (enabled) => {
          const next = await window.api.orchestrationBoard.setOutsideCapture(enabled)
          await ctrl.commit(next)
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
          if (res.ok) {
            toast.success('已直接回复至飞书原话题')
          } else {
            toast.error(res.error || '回复飞书话题失败')
          }
        }}
      />

      <RichConfirmDialog
        request={confirmReq}
        catalog={ctrl.state.agentCatalog}
        agentPreferences={ctrl.state.agentPreferences}
        onClose={() => setConfirmReq(null)}
      />

      <ArchiveVaultDialog
        open={archiveOpen}
        entries={ctrl.state.archive}
        onClose={() => setArchiveOpen(false)}
        onRestore={async (id) => {
          await ctrl.restoreArchive(id)
          toast.success('已从快照无损还原')
        }}
      />

      <ExternalWaitDialog
        open={waitsOpen}
        waits={ctrl.state.externalWaits}
        scripts={ctrl.state.probeScripts}
        bindingSubtask={bindingWaitSubtask}
        onClose={() => {
          setWaitsOpen(false)
          setBindingWaitSubtask(null)
        }}
        onBindWait={async ({ subtask, title, scriptId, customCommand }) => {
          await ctrl.bindExternalWait({ subtask, title, scriptId, customCommand })
          setBindingWaitSubtask(null)
        }}
        onRunProbe={async (waitId) => {
          const next = await window.api.orchestrationBoard.runProbe(waitId)
          await ctrl.commit(next)
          toast.info('已执行 0-Token 探针检测')
        }}
        onWakeWait={async (waitId) => {
          const next = await window.api.orchestrationBoard.wakeWait(waitId)
          await ctrl.commit(next)
          toast.success('已唤醒关联小任务')
        }}
        onAddScript={async (script) => {
          await ctrl.addProbeScript(script)
          toast.success('已沉淀至 0-Token 脚本库')
        }}
      />

      <FeishuSettingsDialog
        open={settingsOpen}
        state={ctrl.state}
        onClose={() => setSettingsOpen(false)}
        onCommitState={ctrl.commit}
      />
    </>
  )
}
