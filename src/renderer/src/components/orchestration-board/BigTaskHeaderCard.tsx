import { GripVertical, Plus, Zap } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type { BigTaskItem } from '../../../../shared/orchestration-board/orchestration-board-types'

type BigTaskHeaderCardProps = {
  bigTask: BigTaskItem
  seqBySubtaskId: ReadonlyMap<string, number>
  onRenameBigTask: (bigTaskId: string, title: string) => void
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onHighlightMerge: (active: boolean) => void
  onDropSubtaskOnBigTask: (subtaskId: string, targetBigTask: BigTaskItem) => void
  onDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => void
}

export function BigTaskHeaderCard({
  bigTask,
  seqBySubtaskId,
  onRenameBigTask,
  onQuickAddSubtask,
  onHighlightMerge,
  onDropSubtaskOnBigTask,
  onDropStagingOnBigTask
}: BigTaskHeaderCardProps): React.JSX.Element {
  const [editingTitle, setEditingTitle] = useState(false)
  const [draftTitle, setDraftTitle] = useState(bigTask.title)

  return (
    <div
      onDragOver={(event) => {
        if (
          event.dataTransfer.types.includes('application/x-orca-subtask') ||
          event.dataTransfer.types.includes('application/x-orca-staging')
        ) {
          event.preventDefault()
          onHighlightMerge(true)
        }
      }}
      onDragLeave={() => onHighlightMerge(false)}
      onDrop={(event) => {
        const subId = event.dataTransfer.getData('application/x-orca-subtask')
        const stgId = event.dataTransfer.getData('application/x-orca-staging')
        if (subId) {
          event.preventDefault()
          event.stopPropagation()
          onHighlightMerge(false)
          onDropSubtaskOnBigTask(subId, bigTask)
          return
        }
        if (stgId) {
          event.preventDefault()
          event.stopPropagation()
          onHighlightMerge(false)
          onDropStagingOnBigTask(stgId, bigTask)
        }
      }}
      className="flex flex-col justify-between gap-2 rounded-lg border border-border/80 bg-card p-2.5"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1">
          <GripVertical className="size-3.5 shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing" />
          {editingTitle ? (
            <Input
              value={draftTitle}
              autoFocus
              surface="inline"
              className="flex-1"
              onChange={(event) => setDraftTitle(event.target.value)}
              onBlur={() => {
                setEditingTitle(false)
                if (draftTitle.trim() && draftTitle.trim() !== bigTask.title) {
                  onRenameBigTask(bigTask.id, draftTitle.trim())
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur()
                }
                if (event.key === 'Escape') {
                  setDraftTitle(bigTask.title)
                  setEditingTitle(false)
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-foreground hover:underline"
              onClick={() => {
                setDraftTitle(bigTask.title)
                setEditingTitle(true)
              }}
            >
              {bigTask.title}
            </button>
          )}
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`向 ${bigTask.title} 新增小任务`}
            onClick={() => onQuickAddSubtask(bigTask)}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-3xs text-muted-foreground">
          <span className="truncate">
            {bigTask.defaultEngine.agent.toUpperCase()} · {bigTask.defaultEngine.model}
          </span>
          {bigTask.pinnedFacts.length > 0 ? (
            <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 py-0.5 tabular-nums">
              定论 {bigTask.pinnedFacts.length}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap gap-1 pt-1">
        {bigTask.slots.map((slot) => {
          const busySeq = slot.busySubtaskId ? seqBySubtaskId.get(slot.busySubtaskId) : undefined
          return (
            <span
              key={slot.id}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-3xs tabular-nums',
                slot.kind === 'temporary'
                  ? 'border-border bg-secondary text-secondary-foreground'
                  : slot.busySubtaskId
                    ? 'border-border bg-background text-foreground'
                    : 'border-border/60 bg-muted/40 text-muted-foreground'
              )}
            >
              {slot.kind === 'temporary' ? (
                <Zap className="size-2.5 text-agent-question" />
              ) : (
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    slot.busySubtaskId ? 'bg-agent-working' : 'bg-muted-foreground/45'
                  )}
                />
              )}
              <span>{slot.label}</span>
              <span className="text-muted-foreground">
                {slot.busySubtaskId ? `忙 #${busySeq ?? ''}` : '空闲'}
              </span>
            </span>
          )
        })}
      </div>
    </div>
  )
}
