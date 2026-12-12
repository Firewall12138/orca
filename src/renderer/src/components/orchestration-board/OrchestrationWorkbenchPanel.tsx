import { Plus, Trash2 } from 'lucide-react'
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
import { BigTaskRow, BOARD_COLUMNS } from './BigTaskRow'
import { FocusOverviewSection } from './FocusOverviewSection'
import { OrchestrationWorkbenchHeader } from './OrchestrationWorkbenchHeader'
import { RequirementRail } from './RequirementRail'
import { useWorkbenchFloatingBounds } from './use-workbench-floating-bounds'
import { WorkbenchResizeHandles } from './WorkbenchResizeHandles'

type OrchestrationWorkbenchPanelProps = {
  open: boolean
  state: OrchestrationBoardState
  activeRequirement: RequirementItem | null
  unlinkedCards: readonly DashboardCard[]
  maximized: boolean
  elevated?: boolean
  onFocusSurface?: () => void
  onToggleMaximized: () => void
  onClose: () => void
  onViewModeChange: (mode: 'focus' | 'requirement') => void
  onSelectRequirement: (requirementId: string) => void
  onCreateRequirement: (input: { name?: string; rawContext?: string }) => Promise<void>
  onRenameRequirement: (requirementId: string, name: string) => Promise<void>
  onCreateBigTask: (requirementId: string, title: string) => Promise<void>
  onRenameBigTask: (bigTaskId: string, title: string) => void
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  onCompleteSubtask: (subtaskId: string) => Promise<void>
  onTriggerUrgent: (subtask: SubtaskItem) => void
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

  const activeBigTasks = useMemo(
    () =>
      activeRequirement
        ? state.bigTasks
            .filter((bt) => bt.requirementId === activeRequirement.id)
            .sort((a, b) => a.order - b.order)
        : [],
    [activeRequirement, state.bigTasks]
  )

  const waitsBySubtaskId = useMemo(
    () => new Map(state.externalWaits.map((wait) => [wait.subtaskId, wait])),
    [state.externalWaits]
  )
  const visibleColumns = useMemo(
    () =>
      floating.layout.hideDoneColumn
        ? BOARD_COLUMNS.filter((col) => col.key !== 'done')
        : BOARD_COLUMNS,
    [floating.layout.hideDoneColumn]
  )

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
        maximized && 'top-3 bottom-3 left-3 right-11'
      )}
      style={
        maximized
          ? undefined
          : {
              left: floating.bounds.left,
              top: floating.bounds.top,
              width: floating.bounds.width,
              height: floating.bounds.height
            }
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
        activeRequirementName={activeRequirement?.name ?? null}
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
                  onSelectRequirement={props.onSelectRequirement}
                  onCreateRequirement={props.onCreateRequirement}
                  onRenameRequirement={props.onRenameRequirement}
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
              {activeRequirement && unlinkedCards.length > 0 && activeBigTasks[0] ? (
                <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-2xs">
                  <span className="text-muted-foreground">
                    发现 {unlinkedCards.length} 个未归类活跃会话：
                  </span>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                    {unlinkedCards.slice(0, 3).map((card) => (
                      <button
                        key={card.paneKey}
                        type="button"
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-card px-2 py-0.5 text-3xs text-foreground hover:bg-accent"
                        onClick={() => void props.onAdoptUnlinkedCard(card, activeBigTasks[0].id)}
                      >
                        <Plus className="size-2.5" />
                        收编「{(card.conversationName || card.task || '会话').slice(0, 16)}」
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-3">
                {!activeRequirement ? (
                  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                    请在左侧新建需求或选择一个 Orca Worktree 开始编排
                  </div>
                ) : (
                  <div
                    className={cn(
                      'flex flex-col gap-2.5',
                      floating.layout.hideDoneColumn ? 'min-w-[680px]' : 'min-w-[820px]'
                    )}
                  >
                    <div
                      className={cn(
                        'sticky top-0 z-10 grid gap-2 rounded-lg border border-border/70 bg-card/95 px-2 py-1.5 backdrop-blur-xs',
                        floating.layout.hideDoneColumn
                          ? 'grid-cols-[188px_repeat(4,minmax(124px,1fr))]'
                          : 'grid-cols-[188px_repeat(5,minmax(124px,1fr))]'
                      )}
                    >
                      <div className="flex items-center justify-between px-1">
                        <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                          大任务与热槽位
                        </span>
                        <Button
                          type="button"
                          variant="ghost-muted"
                          size="xs"
                          onClick={() => setAddingBigTask((prev) => !prev)}
                        >
                          <Plus className="size-3" />
                          大任务
                        </Button>
                      </div>
                      {visibleColumns.map((col) => (
                        <div
                          key={col.key}
                          className="flex items-center justify-between px-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground"
                        >
                          <span>{col.label}</span>
                          <span className="font-mono text-3xs tabular-nums">
                            {
                              state.subtasks.filter(
                                (s) =>
                                  s.requirementId === activeRequirement.id &&
                                  (col.key === 'attention'
                                    ? s.status === 'awaiting_reply' || s.status === 'blocked'
                                    : s.status === col.key)
                              ).length
                            }
                          </span>
                        </div>
                      ))}
                    </div>

                    {addingBigTask ? (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-2">
                        <Input
                          value={newBigTaskTitle}
                          autoFocus
                          placeholder="输入简明大任务名（<=10字，如：离线数据核验）"
                          density="compact"
                          className="max-w-xs"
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
                        dense={floating.layout.dense}
                        hideDoneColumn={floating.layout.hideDoneColumn}
                        onRenameBigTask={props.onRenameBigTask}
                        onQuickAddSubtask={props.onQuickAddSubtask}
                        onSelectSubtask={props.onSelectSubtask}
                        onOpenSession={props.onOpenSession}
                        onTriggerUrgent={props.onTriggerUrgent}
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

              {dragging ? (
                <div
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes('application/x-orca-subtask')) {
                      event.preventDefault()
                      setTrashHovered(true)
                    }
                  }}
                  onDragLeave={() => setTrashHovered(false)}
                  onDrop={(event) => {
                    setTrashHovered(false)
                    setDragging(false)
                    const subId = event.dataTransfer.getData('application/x-orca-subtask')
                    if (subId) {
                      event.preventDefault()
                      props.onDropSubtaskOnTrash(subId)
                    }
                  }}
                  className={cn(
                    'mx-3 mb-2 flex h-9 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground transition-colors',
                    trashHovered && 'border-destructive bg-destructive/10 text-destructive'
                  )}
                >
                  <Trash2 className="size-3.5" />
                  <span>拖放到此处安全移出看板（完整快照保留在回收站）</span>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
