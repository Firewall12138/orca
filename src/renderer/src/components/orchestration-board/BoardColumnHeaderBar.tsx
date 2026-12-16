import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type {
  BigTaskItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { collectSubtaskChainStacks } from '../../../../shared/orchestration-board/orchestration-subtask-chain'
import type { BoardColumnKey } from './BigTaskRow'
import type { BoardColumnWidthKey, BoardColumnWidths } from './use-workbench-floating-bounds'

type VisibleColumnDef = {
  key: BoardColumnKey
  label: string
}

type BoardColumnHeaderBarProps = {
  gridTemplateColumns: string
  columnWidths: BoardColumnWidths
  visibleColumns: readonly VisibleColumnDef[]
  subtasks: readonly SubtaskItem[]
  bigTasks: readonly BigTaskItem[]
  activeRequirementId: string
  onToggleAddBigTask: () => void
  onResizeColumn: (key: BoardColumnWidthKey, width: number) => void
  onResetColumn: (key: BoardColumnWidthKey) => void
}

export function BoardColumnHeaderBar({
  gridTemplateColumns,
  columnWidths,
  visibleColumns,
  subtasks,
  bigTasks,
  activeRequirementId,
  onToggleAddBigTask,
  onResizeColumn,
  onResetColumn
}: BoardColumnHeaderBarProps): React.JSX.Element {
  const [resizingKey, setResizingKey] = useState<BoardColumnWidthKey | null>(null)
  const reqStacks = collectSubtaskChainStacks(
    subtasks.filter((s) => s.requirementId === activeRequirementId),
    bigTasks
  )
  const dragRef = useRef<{
    key: BoardColumnWidthKey
    pointerId: number
    startX: number
    startWidth: number
  } | null>(null)

  const renderResizeHandle = (key: BoardColumnWidthKey, label: string) => (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`调整「${label}」列宽度（双击重置）`}
      title="拖拽调整列宽，双击恢复默认宽度"
      onDoubleClick={(event) => {
        event.stopPropagation()
        onResetColumn(key)
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        dragRef.current = {
          key,
          pointerId: event.pointerId,
          startX: event.clientX,
          startWidth: columnWidths[key]
        }
        setResizingKey(key)
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) {
          return
        }
        onResizeColumn(drag.key, drag.startWidth + (event.clientX - drag.startX))
      }}
      onPointerUp={(event) => {
        if (dragRef.current?.pointerId === event.pointerId) {
          dragRef.current = null
          setResizingKey(null)
        }
      }}
      onPointerCancel={(event) => {
        if (dragRef.current?.pointerId === event.pointerId) {
          dragRef.current = null
          setResizingKey(null)
        }
      }}
      className={cn(
        'group/col-resizer absolute top-0 -right-1.5 bottom-0 z-10 flex w-3 cursor-col-resize items-center justify-center select-none'
      )}
    >
      <span
        className={cn(
          'h-3.5 w-0.5 rounded-full transition-colors',
          resizingKey === key
            ? 'bg-ring'
            : 'bg-border/70 group-hover/col-resizer:h-4 group-hover/col-resizer:bg-ring/70'
        )}
      />
    </div>
  )

  return (
    <div className="sticky top-0 z-20 bg-background pt-2.5 pb-1.5">
      <div
        className="grid gap-2 rounded-lg border border-border/70 bg-card px-2 py-1.5"
        style={{ gridTemplateColumns }}
      >
        <div className="relative flex min-w-0 items-center justify-between px-1 pr-2">
          <span className="truncate text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            大任务
          </span>
          <Button type="button" variant="ghost-muted" size="xs" onClick={onToggleAddBigTask}>
            <Plus className="size-3" />
            大任务
          </Button>
          {renderResizeHandle('bigTask', '大任务')}
        </div>
        {visibleColumns.map((col) => {
          const count = reqStacks.reduce((sum, stack) => {
            const colOfHead: BoardColumnKey =
              stack.head.status === 'awaiting_reply' || stack.head.status === 'blocked'
                ? 'attention'
                : stack.head.status === 'waiting'
                  ? 'running'
                  : stack.head.status
            return colOfHead === col.key ? sum + 1 : sum
          }, 0)
          return (
            <div
              key={col.key}
              className="relative flex min-w-0 items-center justify-between px-1.5 pr-2.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              <span className="truncate">{col.label}</span>
              <span className="shrink-0 font-mono text-3xs tabular-nums">{count}</span>
              {renderResizeHandle(col.key, col.label)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
