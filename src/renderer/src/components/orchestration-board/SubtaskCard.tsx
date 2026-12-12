import { Clock, ExternalLink, Zap } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type {
  ExternalWaitItem,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'

function statusDotClass(status: SubtaskStatus): string {
  switch (status) {
    case 'running':
      return 'bg-agent-working'
    case 'awaiting_reply':
      return 'bg-agent-question'
    case 'blocked':
      return 'bg-destructive'
    case 'reviewing':
      return 'bg-foreground/75'
    case 'done':
      return 'bg-muted-foreground/30'
    default:
      return 'bg-muted-foreground/50'
  }
}

function compactEngineLabel(agent: string, model: string, compact: boolean): string {
  const tail = model.includes('/') ? model.slice(model.lastIndexOf('/') + 1) : model
  if (compact) {
    return tail.length > 11 ? `${tail.slice(0, 10)}…` : tail
  }
  const shortTail = tail.length > 14 ? `${tail.slice(0, 13)}…` : tail
  return `${agent.toUpperCase()} · ${shortTail}`
}

type SubtaskCardProps = {
  subtask: SubtaskItem
  externalWait?: ExternalWaitItem
  dense?: boolean
  isMergeTarget?: boolean
  onSelect: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  onTriggerUrgent: (subtask: SubtaskItem) => void
  onDragStartCard: (subtaskId: string) => void
  onDragEndCard: () => void
  onDropOnSubtask: (targetSubtask: SubtaskItem, event: React.DragEvent) => void
}

/** Minimalist 2-line card strictly matching Orca's monochrome chrome; full details live in the Dialog. */
export function SubtaskCard({
  subtask,
  externalWait,
  dense = false,
  isMergeTarget = false,
  onSelect,
  onOpenSession,
  onTriggerUrgent,
  onDragStartCard,
  onDragEndCard,
  onDropOnSubtask
}: SubtaskCardProps): React.JSX.Element {
  const hasTrailingBadge = Boolean(
    externalWait || (subtask.status === 'waiting' && subtask.queueOrder > 0)
  )

  return (
    <div
      draggable
      role="button"
      tabIndex={0}
      data-subtask-id={subtask.id}
      onClick={() => onSelect(subtask)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(subtask)
        }
      }}
      onDragStart={(event) => {
        event.stopPropagation()
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-orca-subtask', subtask.id)
        onDragStartCard(subtask.id)
      }}
      onDragEnd={onDragEndCard}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onDropOnSubtask(subtask, event)
      }}
      className={cn(
        'group relative flex cursor-pointer flex-col rounded-lg border border-border/80 bg-card text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        dense ? 'gap-1 px-2 py-1.5' : 'gap-1.5 px-2.5 py-2',
        subtask.status === 'done' && 'opacity-70',
        isMergeTarget && 'border-ring bg-accent/60 ring-1 ring-ring'
      )}
    >
      <div className="flex items-start gap-1.5">
        <span className="shrink-0 font-mono text-3xs leading-4 text-muted-foreground tabular-nums">
          #{subtask.seq}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 text-xs font-medium leading-4 text-foreground',
            dense ? 'line-clamp-1' : 'line-clamp-2'
          )}
        >
          {subtask.title}
        </span>
      </div>

      <div
        className="flex items-center gap-1.5 text-3xs text-muted-foreground"
        title={`${subtask.engine.agent.toUpperCase()} · ${subtask.engine.model || '默认'}${subtask.engine.effort ? ` (${subtask.engine.effort})` : ''}${subtask.engine.contextSize === 'max' ? ' · Max' : ''}`}
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass(subtask.status))} />
        {subtask.status === 'waiting' && subtask.queueOrder > 0 && !externalWait ? (
          <>
            <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
              排队 #{subtask.queueOrder}
            </span>
            <button
              type="button"
              className="ml-auto inline-flex h-4 shrink-0 items-center gap-0.5 rounded border border-border bg-secondary px-1 text-3xs text-secondary-foreground transition-colors hover:bg-accent"
              onClick={(event) => {
                event.stopPropagation()
                onTriggerUrgent(subtask)
              }}
            >
              <Zap className="size-2.5" />
              加急
            </button>
          </>
        ) : (
          <>
            <span className="truncate font-mono">
              {compactEngineLabel(subtask.engine.agent, subtask.engine.model, hasTrailingBadge)}
            </span>
            {externalWait ? (
              <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-3xs text-foreground">
                <Clock className="size-2.5" />
                等外部
              </span>
            ) : (
              <button
                type="button"
                className="ml-auto hidden shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-3xs text-muted-foreground hover:bg-accent hover:text-foreground group-hover:inline-flex"
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenSession(subtask)
                }}
              >
                <ExternalLink className="size-2.5" />
                打开对话
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
