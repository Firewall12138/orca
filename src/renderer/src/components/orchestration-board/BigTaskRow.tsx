import { useMemo, useState } from 'react'
import { cn } from '@/lib/class-names'
import type {
  BigTaskItem,
  ExternalWaitItem,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { collectSubtaskChainStacks } from '../../../../shared/orchestration-board/orchestration-subtask-chain'
import { BigTaskHeaderCard } from './BigTaskHeaderCard'
import { SubtaskStackCard } from './SubtaskStackCard'

export type BoardColumnKey = 'running' | 'attention' | 'reviewing' | 'done'

export const BOARD_COLUMNS: readonly {
  key: BoardColumnKey
  label: string
  targetStatus: SubtaskStatus
}[] = [
  { key: 'running', label: '进行中', targetStatus: 'running' },
  { key: 'attention', label: '需我介入', targetStatus: 'awaiting_reply' },
  { key: 'reviewing', label: '待验收', targetStatus: 'reviewing' },
  { key: 'done', label: '已完成', targetStatus: 'done' }
]

function columnKeyForSubtask(status: SubtaskStatus): BoardColumnKey {
  if (status === 'awaiting_reply' || status === 'blocked') {
    return 'attention'
  }
  if (status === 'waiting') {
    return 'running'
  }
  return status
}

type BigTaskRowProps = {
  bigTask: BigTaskItem
  subtasks: readonly SubtaskItem[]
  externalWaitsBySubtaskId: ReadonlyMap<string, ExternalWaitItem>
  gridTemplateColumns: string
  dense?: boolean
  hideDoneColumn?: boolean
  onSelectBigTask: (bigTask: BigTaskItem) => void
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  activities?: ReadonlyMap<string, string>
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
  onDragStateChange: (dragging: boolean) => void
}

export function BigTaskRow({
  bigTask,
  subtasks,
  externalWaitsBySubtaskId,
  gridTemplateColumns,
  dense = false,
  hideDoneColumn = false,
  onSelectBigTask,
  onQuickAddSubtask,
  onSelectSubtask,
  onOpenSession,
  activities,
  onStartSubtask,
  onTriggerUrgent,
  onQueueAfterSubtask,
  onMoveSubtaskToColumn,
  onDropBigTask,
  onDropSubtaskOnBigTask,
  onDropSubtaskOnSubtask,
  onDropStagingOnBigTask,
  onDropStagingOnSubtask,
  onDragStateChange
}: BigTaskRowProps): React.JSX.Element {
  const [rowDropZone, setRowDropZone] = useState<'before' | 'merge' | 'after' | null>(null)
  const [hoveredCol, setHoveredCol] = useState<BoardColumnKey | null>(null)
  const columns = hideDoneColumn ? BOARD_COLUMNS.filter((col) => col.key !== 'done') : BOARD_COLUMNS

  const stacks = useMemo(() => collectSubtaskChainStacks(subtasks, [bigTask]), [subtasks, bigTask])
  const hasIdlePersistentSlot = bigTask.slots.some(
    (slot) => slot.kind === 'persistent' && !slot.busySubtaskId
  )

  const resolveRowDropZone = (
    event: React.DragEvent<HTMLDivElement>
  ): 'before' | 'merge' | 'after' => {
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1)
    if (ratio < 0.24) {
      return 'before'
    }
    if (ratio > 0.76) {
      return 'after'
    }
    return 'merge'
  }

  return (
    <div
      draggable
      data-big-task-row={bigTask.id}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-orca-bigtask', bigTask.id)
        onDragStateChange(true)
      }}
      onDragEnd={() => {
        setRowDropZone(null)
        onDragStateChange(false)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-orca-bigtask')) {
          event.preventDefault()
          setRowDropZone(resolveRowDropZone(event))
        }
      }}
      onDragLeave={() => setRowDropZone(null)}
      onDrop={(event) => {
        const draggedBt = event.dataTransfer.getData('application/x-orca-bigtask')
        if (draggedBt) {
          event.preventDefault()
          const zone = resolveRowDropZone(event)
          setRowDropZone(null)
          if (draggedBt !== bigTask.id) {
            onDropBigTask(draggedBt, bigTask.id, zone)
          }
        }
      }}
      style={{ gridTemplateColumns }}
      className={cn(
        'relative grid rounded-xl border border-border/70 bg-muted/20 transition-colors',
        dense ? 'gap-1.5 p-1.5' : 'gap-2 p-2',
        rowDropZone === 'merge' && 'border-ring bg-accent/35 ring-1 ring-ring'
      )}
    >
      {rowDropZone === 'before' ? (
        <div className="pointer-events-none absolute -top-1.5 right-2 left-2 h-0.5 rounded-full bg-primary" />
      ) : null}
      {rowDropZone === 'after' ? (
        <div className="pointer-events-none absolute right-2 -bottom-1.5 left-2 h-0.5 rounded-full bg-primary" />
      ) : null}

      <BigTaskHeaderCard
        bigTask={bigTask}
        subtasks={subtasks}
        dense={dense}
        onSelectBigTask={onSelectBigTask}
        onQuickAddSubtask={onQuickAddSubtask}
        onHighlightMerge={(active) => setRowDropZone(active ? 'merge' : null)}
        onDropSubtaskOnBigTask={onDropSubtaskOnBigTask}
        onDropStagingOnBigTask={onDropStagingOnBigTask}
      />

      {columns.map((col) => {
        const colStacks = stacks
          .filter((stack) => columnKeyForSubtask(stack.head.status) === col.key)
          .sort(
            (a, b) => a.head.queueOrder - b.head.queueOrder || b.head.updatedAt - a.head.updatedAt
          )

        return (
          <div
            key={col.key}
            onDragOver={(event) => {
              if (
                event.dataTransfer.types.includes('application/x-orca-subtask') ||
                event.dataTransfer.types.includes('application/x-orca-staging')
              ) {
                event.preventDefault()
                setHoveredCol(col.key)
              }
            }}
            onDragLeave={() => setHoveredCol((prev) => (prev === col.key ? null : prev))}
            onDrop={(event) => {
              setHoveredCol(null)
              const subId = event.dataTransfer.getData('application/x-orca-subtask')
              if (subId) {
                event.preventDefault()
                event.stopPropagation()
                onMoveSubtaskToColumn(subId, bigTask.id, col.targetStatus)
                return
              }
              const stgId = event.dataTransfer.getData('application/x-orca-staging')
              if (stgId) {
                event.preventDefault()
                event.stopPropagation()
                onDropStagingOnBigTask(stgId, bigTask)
              }
            }}
            className={cn(
              'flex flex-col rounded-lg border border-transparent bg-background/60 transition-colors',
              dense ? 'min-h-[68px] gap-1 p-1' : 'min-h-[84px] gap-1.5 p-1.5',
              hoveredCol === col.key && 'border-ring bg-accent/35'
            )}
          >
            {colStacks.map((stack) => (
              <SubtaskStackCard
                key={stack.head.id}
                stack={stack}
                activity={activities?.get(stack.head.id)}
                hasIdlePersistentSlot={hasIdlePersistentSlot}
                dense={dense}
                externalWaitsBySubtaskId={externalWaitsBySubtaskId}
                onSelect={onSelectSubtask}
                onOpenSession={onOpenSession}
                onStartSubtask={onStartSubtask}
                onTriggerUrgent={onTriggerUrgent}
                onQueueAfterSubtask={onQueueAfterSubtask}
                onDragStartCard={() => onDragStateChange(true)}
                onDragEndCard={() => onDragStateChange(false)}
                onDropOnSubtask={(target, event) => {
                  const sourceSubId = event.dataTransfer.getData('application/x-orca-subtask')
                  if (sourceSubId && sourceSubId !== target.id) {
                    onDropSubtaskOnSubtask(sourceSubId, target)
                    return
                  }
                  const stgId = event.dataTransfer.getData('application/x-orca-staging')
                  if (stgId) {
                    onDropStagingOnSubtask(stgId, target)
                  }
                }}
              />
            ))}
          </div>
        )
      })}
    </div>
  )
}
