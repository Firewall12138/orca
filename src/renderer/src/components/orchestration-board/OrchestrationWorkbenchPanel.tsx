import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { BigTaskDetailView } from './BigTaskDetailView'
import { BigTaskRow, BOARD_COLUMNS } from './BigTaskRow'
import { BoardColumnHeaderBar } from './BoardColumnHeaderBar'
import { BoardHorizontalScrollbar } from './BoardHorizontalScrollbar'
import { FocusOverviewSection } from './FocusOverviewSection'
import type { BigTaskDetailsPatch } from './orchestration-board-bigtask-actions'
import {
  BoardTrashDropBar,
  MergeSuggestionsBanner,
  UnlinkedSessionsBanner
} from './OrchestrationWorkbenchAuxBars'
import { OrchestrationWorkbenchHeader } from './OrchestrationWorkbenchHeader'
import { RequirementRail } from './RequirementRail'
import { useBoardScrollPosition, useWorkbenchFloatingBounds } from './use-workbench-floating-bounds'
import { WorkbenchResizeHandles } from './WorkbenchResizeHandles'

type OrchestrationWorkbenchPanelProps = {
  open: boolean
  state: OrchestrationBoardState
  activeRequirement: RequirementItem | null
  selectedBigTaskId: string | null
  unlinkedCards: readonly DashboardCard[]
  maximized: boolean
  elevated?: boolean
  onFocusSurface?: () => void
  onToggleMaximized: () => void
  onClose: () => void
  onViewModeChange: (mode: 'focus' | 'requirement') => void
  onAutoAdvanceQueueChange?: (enabled: boolean) => void
  onSelectRequirement: (requirementId: string) => void
  onCreateRequirement: (input: { name?: string; rawContext?: string }) => Promise<void>
  onRenameRequirement: (requirementId: string, name: string) => Promise<void>
  onManageRequirement?: (requirement: RequirementItem) => void
  onCreateBigTask: (requirementId: string, title: string) => Promise<void>
  onSelectBigTask: (bigTaskId: string | null) => void
  onUpdateBigTaskDetails: (bigTaskId: string, patch: BigTaskDetailsPatch) => Promise<void>
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  activities?: ReadonlyMap<string, string>
  onCompleteSubtask: (subtaskId: string) => Promise<void>
  onStartSubtask: (subtask: SubtaskItem) => void
  onTriggerUrgent: (subtask: SubtaskItem, instructionId?: string) => void
  onQueueAfterSubtask?: (anchor: SubtaskItem) => void
  onMoveSubtaskToColumn: (subtaskId: string, bigTaskId: string, status: SubtaskStatus) => void
  onDropBigTask: (
    sourceBigTaskId: string,
    targetBigTaskId: string,
    zone: 'before' | 'merge' | 'after'
  ) => void
  onDropSubtaskOnBigTask: (subtaskId: string, targetBigTask: BigTaskItem) => void
  onDropSubtaskOnSubtask: (sourceSubtaskId: string, targetSubtask: SubtaskItem) => void
  onDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => void
  onDropStagingOnSubtask: (stagingCardId: string, targetSubtask: SubtaskItem) => void
  onDropSubtaskOnTrash: (subtaskId: string) => void
  onAdoptUnlinkedCard: (card: DashboardCard, bigTaskId: string) => Promise<void>
  onOpenMergeSuggestions?: () => void
  onOpenWaits: () => void
  onOpenArchive: () => void
  onOpenSettings: () => void
  onToggleInbox: () => void
}

export function OrchestrationWorkbenchPanel(
  props: OrchestrationWorkbenchPanelProps
): React.JSX.Element | null {
  const { open, state, activeRequirement, unlinkedCards, maximized } = props
  const [newBigTaskTitle, setNewBigTaskTitle] = useState('')
  const [addingBigTask, setAddingBigTask] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [trashHovered, setTrashHovered] = useState(false)
  const floating = useWorkbenchFloatingBounds(maximized)
  const railDragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const boardScrollRef = useBoardScrollPosition(
    open && !props.selectedBigTaskId && state.viewMode === 'requirement',
    activeRequirement?.id
  )

  const activeBigTasks = useMemo(
    () =>
      activeRequirement
        ? state.bigTasks
            .filter((bt) => bt.requirementId === activeRequirement.id)
            .sort((a, b) => a.order - b.order)
        : [],
    [activeRequirement, state.bigTasks]
  )

  const selectedBigTask = useMemo(
    () =>
      props.selectedBigTaskId
        ? (activeBigTasks.find((bt) => bt.id === props.selectedBigTaskId) ?? null)
        : null,
    [activeBigTasks, props.selectedBigTaskId]
  )

  const waitsBySubtaskId = useMemo(
    () =>
      new Map(
        state.externalWaits
          .filter((w) => w.subtaskId && w.status === 'watching')
          .map((w) => [w.subtaskId, w])
      ),
    [state.externalWaits]
  )
  const mergeSuggestions = state.mergeAdvisor?.suggestions
  const activeMergeSuggestions = useMemo(
    () =>
      activeRequirement && mergeSuggestions
        ? mergeSuggestions.filter((item) => item.requirementId === activeRequirement.id)
        : [],
    [activeRequirement, mergeSuggestions]
  )
  const visibleColumns = floating.layout.hideDoneColumn
    ? BOARD_COLUMNS.filter((col) => col.key !== 'done')
    : BOARD_COLUMNS
  const gridTemplateColumns = useMemo(() => {
    const widths = floating.layout.columnWidths
    return [widths.bigTask, ...visibleColumns.map((col) => widths[col.key])]
      .map((w) => `${w}px`)
      .join(' ')
  }, [floating.layout.columnWidths, visibleColumns])
  const layoutVersion = `${gridTemplateColumns}|${maximized}|${floating.bounds.width}|${floating.layout.railCollapsed}|${floating.layout.railWidth}`

  if (!open) {
    return null
  }

  const handleAddBigTask = async () => {
    if (!activeRequirement || !newBigTaskTitle.trim()) {
      return
    }
    await props.onCreateBigTask(activeRequirement.id, newBigTaskTitle.trim())
    setNewBigTaskTitle('')
    setAddingBigTask(false)
  }

  return (
    <div
      data-orchestration-workbench-panel
      onPointerDownCapture={() => props.onFocusSurface?.()}
      className={cn(
        'fixed flex flex-col overflow-hidden rounded-xl border border-floating-border bg-card text-card-foreground shadow-floating',
        props.elevated ? 'z-[47]' : 'z-[45]',
        maximized && 'top-9 bottom-3 left-3 right-11'
      )}
      style={
        maximized
          ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
          : ({
              left: floating.bounds.left,
              top: floating.bounds.top,
              width: floating.bounds.width,
              height: floating.bounds.height,
              WebkitAppRegion: 'no-drag'
            } as React.CSSProperties)
      }
    >
      {!maximized ? (
        <WorkbenchResizeHandles
          bounds={floating.bounds}
          onPreviewBounds={floating.previewBounds}
          onCommitBounds={floating.commitBounds}
        />
      ) : null}

      <OrchestrationWorkbenchHeader
        viewMode={state.viewMode}
        onViewModeChange={props.onViewModeChange}
        autoAdvanceQueue={state.autoAdvanceQueue !== false}
        onAutoAdvanceQueueChange={props.onAutoAdvanceQueueChange}
        activeRequirementName={activeRequirement?.name ?? null}
        mergeSuggestionCount={mergeSuggestions?.length ?? 0}
        externalWaitCount={state.externalWaits.length}
        archiveCount={state.archive.length}
        stagingCount={state.stagingCards.length}
        feishuConnected={state.feishu.wsState === 'connected'}
        maximized={maximized}
        layout={floating.layout}
        onUpdateLayout={floating.updateLayout}
        onResetLayout={floating.resetBounds}
        headerDragHandlers={floating.headerDragHandlers}
        onToggleMaximized={props.onToggleMaximized}
        onOpenMergeSuggestions={props.onOpenMergeSuggestions}
        onOpenWaits={props.onOpenWaits}
        onOpenArchive={props.onOpenArchive}
        onOpenSettings={props.onOpenSettings}
        onToggleInbox={props.onToggleInbox}
        onClose={props.onClose}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
        {state.viewMode === 'focus' ? (
          <FocusOverviewSection
            state={state}
            onSelectSubtask={props.onSelectSubtask}
            onOpenSession={props.onOpenSession}
            onCompleteSubtask={props.onCompleteSubtask}
            onOpenInbox={props.onToggleInbox}
            onOpenWaits={props.onOpenWaits}
          />
        ) : (
          <>
            {!floating.layout.railCollapsed ? (
              <>
                <RequirementRail
                  width={floating.layout.railWidth}
                  requirements={state.requirements}
                  subtasks={state.subtasks}
                  activeRequirementId={activeRequirement?.id ?? null}
                  onSelectRequirement={(reqId) => {
                    props.onSelectBigTask(null)
                    props.onSelectRequirement(reqId)
                  }}
                  onCreateRequirement={props.onCreateRequirement}
                  onRenameRequirement={props.onRenameRequirement}
                  onManageRequirement={props.onManageRequirement}
                />
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调整需求栏宽度"
                  onPointerDown={(event) => {
                    if (event.button !== 0) {
                      return
                    }
                    event.preventDefault()
                    railDragRef.current = {
                      pointerId: event.pointerId,
                      startX: event.clientX,
                      startWidth: floating.layout.railWidth
                    }
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    const drag = railDragRef.current
                    if (!drag || drag.pointerId !== event.pointerId) {
                      return
                    }
                    floating.updateLayout({
                      railWidth: drag.startWidth + (event.clientX - drag.startX)
                    })
                  }}
                  onPointerUp={(event) => {
                    if (railDragRef.current?.pointerId === event.pointerId) {
                      railDragRef.current = null
                    }
                  }}
                  onPointerCancel={(event) => {
                    if (railDragRef.current?.pointerId === event.pointerId) {
                      railDragRef.current = null
                    }
                  }}
                  className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-ring/50"
                />
              </>
            ) : null}

            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
              {activeRequirement && selectedBigTask ? (
                <BigTaskDetailView
                  requirementName={activeRequirement.name}
                  bigTask={selectedBigTask}
                  subtasks={state.subtasks.filter((s) => s.bigTaskId === selectedBigTask.id)}
                  externalWaitsBySubtaskId={waitsBySubtaskId}
                  catalog={state.agentCatalog}
                  agentPreferences={state.agentPreferences}
                  onBack={() => props.onSelectBigTask(null)}
                  onUpdateBigTask={props.onUpdateBigTaskDetails}
                  onQuickAddSubtask={props.onQuickAddSubtask}
                  onSelectSubtask={props.onSelectSubtask}
                  onOpenSession={props.onOpenSession}
                />
              ) : (
                <>
                  {activeRequirement && unlinkedCards.length > 0 && activeBigTasks[0] ? (
                    <UnlinkedSessionsBanner
                      cards={unlinkedCards}
                      firstBigTaskId={activeBigTasks[0].id}
                      onAdopt={props.onAdoptUnlinkedCard}
                    />
                  ) : null}

                  {activeRequirement &&
                  activeMergeSuggestions.length > 0 &&
                  props.onOpenMergeSuggestions ? (
                    <MergeSuggestionsBanner
                      suggestions={activeMergeSuggestions}
                      onOpenDialog={props.onOpenMergeSuggestions}
                    />
                  ) : null}

                  <div
                    ref={boardScrollRef}
                    onWheel={(event) => {
                      const scroller = boardScrollRef.current
                      if (
                        scroller &&
                        event.shiftKey &&
                        Math.abs(event.deltaY) > Math.abs(event.deltaX)
                      ) {
                        scroller.scrollLeft += event.deltaY
                      }
                    }}
                    className="scrollbar-sleek min-h-0 flex-1 overflow-auto px-3 pb-3 pt-0"
                  >
                    {!activeRequirement ? (
                      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                        请在左侧新建需求或选择一个 Orca Worktree 开始编排
                      </div>
                    ) : (
                      <div className="flex w-max min-w-full flex-col gap-2.5">
                        <BoardColumnHeaderBar
                          gridTemplateColumns={gridTemplateColumns}
                          columnWidths={floating.layout.columnWidths}
                          visibleColumns={visibleColumns}
                          subtasks={state.subtasks}
                          bigTasks={activeBigTasks}
                          activeRequirementId={activeRequirement.id}
                          onToggleAddBigTask={() => setAddingBigTask((prev) => !prev)}
                          onResizeColumn={floating.updateColumnWidth}
                          onResetColumn={floating.resetColumnWidth}
                        />

                        {addingBigTask ? (
                          <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-2">
                            <Input
                              value={newBigTaskTitle}
                              autoFocus
                              placeholder="输入大任务标题（如：编排看板与桌面浮窗自进化）"
                              density="compact"
                              className="max-w-md"
                              onChange={(event) => setNewBigTaskTitle(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  void handleAddBigTask()
                                }
                                if (event.key === 'Escape') {
                                  setAddingBigTask(false)
                                }
                              }}
                            />
                            <Button type="button" size="xs" onClick={() => void handleAddBigTask()}>
                              创建
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => setAddingBigTask(false)}
                            >
                              取消
                            </Button>
                          </div>
                        ) : null}

                        {activeBigTasks.map((bigTask) => (
                          <BigTaskRow
                            key={bigTask.id}
                            bigTask={bigTask}
                            subtasks={state.subtasks.filter((s) => s.bigTaskId === bigTask.id)}
                            externalWaitsBySubtaskId={waitsBySubtaskId}
                            gridTemplateColumns={gridTemplateColumns}
                            dense={floating.layout.dense}
                            hideDoneColumn={floating.layout.hideDoneColumn}
                            onSelectBigTask={(bt) => props.onSelectBigTask(bt.id)}
                            onQuickAddSubtask={props.onQuickAddSubtask}
                            onSelectSubtask={props.onSelectSubtask}
                            onOpenSession={props.onOpenSession}
                            activities={props.activities}
                            onStartSubtask={props.onStartSubtask}
                            onTriggerUrgent={props.onTriggerUrgent}
                            onQueueAfterSubtask={props.onQueueAfterSubtask}
                            onMoveSubtaskToColumn={props.onMoveSubtaskToColumn}
                            onDropBigTask={props.onDropBigTask}
                            onDropSubtaskOnBigTask={props.onDropSubtaskOnBigTask}
                            onDropSubtaskOnSubtask={props.onDropSubtaskOnSubtask}
                            onDropStagingOnBigTask={props.onDropStagingOnBigTask}
                            onDropStagingOnSubtask={props.onDropStagingOnSubtask}
                            onDragStateChange={setDragging}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  <BoardHorizontalScrollbar
                    scrollRef={boardScrollRef}
                    layoutVersion={layoutVersion}
                  />

                  {dragging ? (
                    <BoardTrashDropBar
                      hovered={trashHovered}
                      onHoverChange={setTrashHovered}
                      onDropSubtask={(subId) => {
                        setDragging(false)
                        props.onDropSubtaskOnTrash(subId)
                      }}
                    />
                  ) : null}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
