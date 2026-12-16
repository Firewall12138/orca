import { Plus, Zap } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { requestRelayAction, useNativeQueuePreview } from '@/lib/agent-session/board-relay-bridge'
import { stackRelayItems } from '../../../../shared/orchestration-board/orchestration-relay-projection'
import type {
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { SubtaskChainStack } from '../../../../shared/orchestration-board/orchestration-subtask-chain'
import { SubtaskCard } from './SubtaskCard'

type SubtaskStackCardProps = {
  stack: SubtaskChainStack
  activity?: string
  externalWaitsBySubtaskId: ReadonlyMap<string, ExternalWaitItem>
  hasIdlePersistentSlot: boolean
  dense?: boolean
  onSelect: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  onStartSubtask: (subtask: SubtaskItem) => void
  onTriggerUrgent: (subtask: SubtaskItem, instructionId?: string) => void
  onQueueAfterSubtask?: (anchor: SubtaskItem) => void
  onDragStartCard: (subtaskId: string) => void
  onDragEndCard: () => void
  onDropOnSubtask: (targetSubtask: SubtaskItem, event: React.DragEvent) => void
}

/**
 * Renders an active subtask head with minimalist peeking yellow layers beneath it when
 * serial follow-up subtasks (`blockedBySubtaskId`) are queued in a 1:1 chain.
 */
export function SubtaskStackCard({
  stack,
  activity,
  externalWaitsBySubtaskId,
  hasIdlePersistentSlot,
  dense = false,
  onSelect,
  onOpenSession,
  onStartSubtask,
  onTriggerUrgent,
  onQueueAfterSubtask,
  onDragStartCard,
  onDragEndCard,
  onDropOnSubtask
}: SubtaskStackCardProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const { head, queued } = stack
  const nativeItems = useNativeQueuePreview(head.id)
  const items = [...nativeItems, ...stackRelayItems(stack)]
  const queueSize = items.length
  const firstQueuedLabel = items[0]?.title ?? ''

  if (queueSize === 0) {
    return (
      <SubtaskCard
        subtask={head}
        activity={activity}
        hasIdlePersistentSlot={hasIdlePersistentSlot}
        dense={dense}
        externalWait={externalWaitsBySubtaskId.get(head.id)}
        onSelect={onSelect}
        onOpenSession={onOpenSession}
        onStartSubtask={onStartSubtask}
        onTriggerUrgent={onTriggerUrgent}
        onQueueAfterSubtask={onQueueAfterSubtask}
        onDragStartCard={onDragStartCard}
        onDragEndCard={onDragEndCard}
        onDropOnSubtask={onDropOnSubtask}
      />
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative flex flex-col">
        <div className="relative z-20">
          <SubtaskCard
            subtask={head}
            activity={activity}
            hasIdlePersistentSlot={hasIdlePersistentSlot}
            dense={dense}
            externalWait={externalWaitsBySubtaskId.get(head.id)}
            onSelect={onSelect}
            onOpenSession={onOpenSession}
            onStartSubtask={onStartSubtask}
            onTriggerUrgent={onTriggerUrgent}
            onQueueAfterSubtask={onQueueAfterSubtask}
            onDragStartCard={onDragStartCard}
            onDragEndCard={onDragEndCard}
            onDropOnSubtask={onDropOnSubtask}
          />
        </div>

        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`查看 ${queueSize} 条接力队列项`}
            className="group/deck relative flex w-full cursor-pointer flex-col text-left focus-visible:outline-none"
          >
            <div className="relative z-10 mx-1.5 -mt-1.5 flex items-center gap-1.5 overflow-hidden rounded-b-lg border-x border-b border-board-chain-queued/65 bg-card px-2.5 pt-2 pb-1 text-3xs shadow-xs transition-transform duration-200 ease-out group-hover/deck:translate-y-0.5 group-data-[state=open]/deck:translate-y-0.5">
              <span
                aria-hidden
                className="absolute top-0 bottom-0 left-0 w-[3px] bg-board-chain-queued"
              />
              <span className="shrink-0 font-medium text-muted-foreground">排队中</span>
              <span className="min-w-0 flex-1 truncate text-foreground/90" title={firstQueuedLabel}>
                {firstQueuedLabel}
              </span>
              {queueSize > 1 ? (
                <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                  +{queueSize - 1}
                </span>
              ) : null}
            </div>
            {queueSize >= 2 ? (
              <div className="relative z-0 mx-3 -mt-1 h-2 overflow-hidden rounded-b-lg border-x border-b border-board-chain-queued/40 bg-muted/75 transition-transform duration-200 ease-out group-hover/deck:translate-y-1 group-data-[state=open]/deck:translate-y-1">
                <span
                  aria-hidden
                  className="absolute top-0 bottom-0 left-0 w-[3px] bg-board-chain-queued/65"
                />
              </div>
            ) : null}
          </button>
        </PopoverTrigger>
      </div>

      <PopoverContent side="bottom" align="start" sideOffset={6} className="w-72">
        <div className="p-2">
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-foreground">
              <span className="size-1.5 rounded-full bg-board-chain-queued" />
              排队中 ({queueSize})
            </span>
            {onQueueAfterSubtask ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => {
                  setOpen(false)
                  onQueueAfterSubtask(head)
                }}
              >
                <Plus className="size-3" />
                接力排队
              </Button>
            ) : null}
          </div>

          <div className="scrollbar-sleek flex max-h-80 flex-col gap-1 overflow-y-auto">
            {items.map((item, idx) => {
              const owner =
                item.ownerId === head.id ? head : queued.find((sub) => sub.id === item.ownerId)
              if (!owner) {
                return null
              }
              return (
                <div
                  key={`${item.kind}:${item.ownerId}:${item.id}`}
                  className="flex items-start gap-1.5 rounded-md border border-border/70 border-l-2 border-l-board-chain-queued bg-card p-1.5"
                >
                  {item.kind === 'instruction' ? (
                    <details className="min-w-0 flex-1 text-2xs">
                      <summary className="cursor-pointer break-words text-foreground">
                        {idx + 1}. {item.title}
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                        {item.detail || '仅附件'}
                      </p>
                      {item.attachments?.map((name, index) => (
                        <p key={`${index}:${name}`} className="truncate text-muted-foreground">
                          {name}
                        </p>
                      ))}
                    </details>
                  ) : (
                    <button
                      type="button"
                      className="min-w-0 flex-1 break-words text-left text-2xs"
                      onClick={() => {
                        setOpen(false)
                        if (item.kind === 'native') {
                          onOpenSession(head)
                        } else {
                          onSelect(owner)
                        }
                      }}
                    >
                      {idx + 1}. {item.title}
                    </button>
                  )}
                  {item.kind === 'native' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="shrink-0"
                      onClick={() => {
                        setOpen(false)
                        requestRelayAction({
                          type: 'urgent_native',
                          taskId: head.id,
                          messageId: item.id,
                          title: item.title,
                          text: item.detail || item.title
                        })
                      }}
                    >
                      <Zap className="size-3" />
                      加急
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="shrink-0"
                      onClick={() => {
                        setOpen(false)
                        onTriggerUrgent(owner, item.kind === 'instruction' ? item.id : undefined)
                      }}
                    >
                      <Zap className="size-3" />
                      加急
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
