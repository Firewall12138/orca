import { Clock, ListCollapse, Play, Plus, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type {
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  formatEngineFullTitle,
  formatEngineShortLabel,
  shortModelName,
  statusDotClass
} from './orchestration-board-display'

type SubtaskCardProps = {
  subtask: SubtaskItem
  activity?: string
  externalWait?: ExternalWaitItem
  hasIdlePersistentSlot?: boolean
  dense?: boolean
  isMergeTarget?: boolean
  stackBadgeCount?: number
  onOpenStack?: () => void
  onSelect: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  onStartSubtask?: (subtask: SubtaskItem) => void
  onTriggerUrgent: (subtask: SubtaskItem) => void
  onQueueAfterSubtask?: (anchor: SubtaskItem) => void
  onDragStartCard: (subtaskId: string) => void
  onDragEndCard: () => void
  onDropOnSubtask: (targetSubtask: SubtaskItem, event: React.DragEvent) => void
}

function leftAccentBarClass(status: SubtaskItem['status']): string | null {
  switch (status) {
    case 'running':
      return 'bg-board-chain-running'
    case 'waiting':
      return 'bg-board-chain-queued'
    case 'awaiting_reply':
      return 'bg-agent-question'
    case 'blocked':
      return 'bg-destructive'
    case 'reviewing':
      return 'bg-foreground/30'
    case 'done':
      return null
  }
}

export function SubtaskCard({
  subtask,
  activity,
  externalWait,
  hasIdlePersistentSlot = false,
  dense = false,
  isMergeTarget = false,
  stackBadgeCount = 0,
  onOpenStack,
  onSelect,
  onOpenSession,
  onStartSubtask,
  onTriggerUrgent,
  onQueueAfterSubtask,
  onDragStartCard,
  onDragEndCard,
  onDropOnSubtask
}: SubtaskCardProps): React.JSX.Element {
  const accentBar = leftAccentBarClass(subtask.status)
  const run = subtask.runs.find((item) => item.id === subtask.activeRunId) ?? subtask.runs.at(-1)
  const hasSession = Boolean(run?.sessionId || run?.tabId)
  const open = () => (hasSession ? onOpenSession(subtask) : onSelect(subtask))
  const rawScope = subtask.routingProfile?.scopeSummary?.trim()
  const usefulScope =
    rawScope &&
    rawScope !== subtask.title.trim() &&
    !subtask.title.trim().startsWith(rawScope.slice(0, 12))
      ? rawScope
      : undefined
  const preview =
    subtask.status === 'running'
      ? (activity ?? run?.instruction?.title ?? '等待会话反馈')
      : subtask.status === 'waiting'
        ? '排队中 · 尚未执行'
        : (subtask.question?.prompt ?? usefulScope)
  const hasTrailingBadge = Boolean(
    externalWait || stackBadgeCount > 0 || subtask.status === 'waiting'
  )

  return (
    <div
      draggable
      role="button"
      aria-label={`${hasSession ? '打开对话' : '查看详情'} #${subtask.seq} ${subtask.title}`}
      tabIndex={0}
      data-subtask-id={subtask.id}
      onClick={open}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          open()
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
        'group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border border-border/80 bg-card text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        dense ? 'gap-1 py-1.5 pr-2 pl-2.5' : 'gap-1.5 py-2 pr-2.5 pl-3',
        subtask.status === 'done' && 'opacity-70',
        isMergeTarget && 'border-ring bg-accent/60 ring-1 ring-ring'
      )}
    >
      {accentBar ? (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r-full',
            accentBar
          )}
        />
      ) : null}
      <div className="flex items-start gap-1.5">
        <span className="shrink-0 font-mono text-3xs leading-4 text-muted-foreground tabular-nums">
          #{subtask.seq}
        </span>
        <span
          title={subtask.title}
          className={cn(
            'min-w-0 flex-1 break-words text-xs font-medium leading-4 text-foreground',
            dense && 'line-clamp-2'
          )}
        >
          {subtask.title}
        </span>
        <Button
          type="button"
          variant="ghost-muted-inset"
          size="icon-xs"
          aria-label={`查看 #${subtask.seq} 详情与执行记录`}
          className="ml-auto shrink-0"
          onClick={(event) => {
            event.stopPropagation()
            onSelect(subtask)
          }}
        >
          <ListCollapse className="size-3" />
        </Button>
      </div>

      {preview ? (
        <p className="truncate text-2xs text-muted-foreground" title={preview}>
          {preview}
        </p>
      ) : null}

      <div
        className="flex items-center gap-1.5 text-3xs text-muted-foreground"
        title={formatEngineFullTitle(subtask.engine)}
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass(subtask.status))} />
        {subtask.status === 'waiting' &&
        subtask.queueOrder > 0 &&
        !externalWait &&
        !stackBadgeCount ? (
          <>
            <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">
              #{subtask.queueOrder}
            </span>
            {hasIdlePersistentSlot && onStartSubtask ? (
              <button
                type="button"
                className="ml-auto inline-flex h-4 shrink-0 items-center gap-0.5 rounded border border-border bg-secondary px-1 text-3xs text-secondary-foreground transition-colors hover:bg-accent"
                onClick={(event) => {
                  event.stopPropagation()
                  onStartSubtask(subtask)
                }}
              >
                <Play className="size-2.5" />
                启动
              </button>
            ) : (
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
            )}
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate font-mono">
              {hasTrailingBadge
                ? shortModelName(subtask.engine.model)
                : formatEngineShortLabel(subtask.engine)}
            </span>
            {externalWait ? (
              <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-3xs text-foreground">
                <Clock className="size-2.5" />
                等外部
              </span>
            ) : null}
            {stackBadgeCount > 0 && onOpenStack ? (
              <button
                type="button"
                aria-label={`展开 ${stackBadgeCount} 条接力队列项`}
                className="ml-auto inline-flex h-4 shrink-0 items-center gap-1 rounded-full border border-board-chain-queued/55 bg-board-chain-queued/15 px-1.5 font-mono text-3xs font-medium text-foreground tabular-nums transition-colors hover:bg-board-chain-queued/25"
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenStack()
                }}
              >
                <span className="size-1.5 rounded-full bg-board-chain-queued" />+{stackBadgeCount}
              </button>
            ) : (
              <div className="ml-auto inline-flex shrink-0 items-center gap-0.5">
                {onQueueAfterSubtask &&
                (subtask.status === 'running' ||
                  subtask.status === 'awaiting_reply' ||
                  subtask.status === 'blocked' ||
                  subtask.status === 'reviewing') ? (
                  <button
                    type="button"
                    aria-label={`在 #${subtask.seq} 后排接力任务`}
                    title="排在后面接力（叠层）"
                    className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                    onClick={(event) => {
                      event.stopPropagation()
                      onQueueAfterSubtask(subtask)
                    }}
                  >
                    <Plus className="size-2.5" />
                  </button>
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
