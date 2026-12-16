import { ChevronDown, Layers, Plus, Zap } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import {
  publishNativeQueue,
  requestRelayAction,
  useSessionRelay
} from '@/lib/agent-session/board-relay-bridge'
import type { SessionRelay } from '../../../../../shared/orchestration-board/orchestration-relay-projection'
import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'

export function NativeChatBoardRelay({
  worktreeId,
  sessionId,
  cards,
  onRemoveNativeMessage
}: {
  worktreeId: string | null
  sessionId: string
  cards: readonly QueuedMessageCard[]
  onRemoveNativeMessage?: (messageId: string) => Promise<unknown>
}) {
  const relay = useSessionRelay(worktreeId, sessionId)
  const taskId = relay?.taskId
  const removeRef = useRef(onRemoveNativeMessage)
  useLayoutEffect(() => {
    removeRef.current = onRemoveNativeMessage
  }, [onRemoveNativeMessage])
  useLayoutEffect(() => {
    if (!taskId) {
      return
    }
    return publishNativeQueue(taskId, cards, async (messageId) => {
      await removeRef.current?.(messageId)
    })
  }, [taskId, cards])
  // Avoid cluttering the chat composer with an empty "#seq 看板任务" bar or duplicating native queued messages.
  return relay && relay.items.length > 0 ? (
    <BoardRelayStrip key={relay.taskId} relay={relay} />
  ) : null
}

function BoardRelayStrip({ relay }: { relay: SessionRelay }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { seq, taskId, paused } = relay
  const items = relay.items
  const queued = t('components.native-chat.boardRelay.queued', 'Queue next')
  const label = t('components.native-chat.boardRelay.label', 'Board queue')
  return (
    <div className="shrink-0 bg-chat-pane px-3 pt-2 sm:px-4" data-board-chat-relay="">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) items-center gap-1 rounded-lg border border-border bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
        <Layers className="size-3.5 shrink-0 text-board-chain-queued" />
        <span className="shrink-0 font-mono">#{seq}</span>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`${label} · ${items.length}`}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="shrink-0 font-medium text-foreground">
                {paused ? t('components.native-chat.boardRelay.paused', 'Queue paused') : queued} +
                {items.length}
              </span>
              <span className="min-w-0 flex-1 truncate">{items[0]?.title}</span>
              <ChevronDown className="size-3.5 shrink-0" />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="start" className="w-72">
            <div className="scrollbar-sleek flex max-h-64 flex-col gap-1 overflow-y-auto p-2">
              <span className="text-xs text-muted-foreground">
                #{seq} · {label}
              </span>
              {items.map((item, index) => (
                <div
                  key={`${item.ownerId}:${item.id}`}
                  className="flex items-start gap-2 rounded-md border-l-2 border-board-chain-queued bg-muted/50 p-2"
                >
                  <div className="min-w-0 flex-1 break-words text-xs text-foreground">
                    {index + 1}. {item.title}
                    {item.detail && item.detail !== item.title ? (
                      <p className="whitespace-pre-wrap text-muted-foreground">{item.detail}</p>
                    ) : null}
                    {item.attachments?.map((name, i) => (
                      <p className="truncate text-muted-foreground" key={`${i}:${name}`}>
                        {name}
                      </p>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setOpen(false)
                      requestRelayAction({
                        type: 'urgent',
                        taskId: item.ownerId,
                        instructionId: item.kind === 'instruction' ? item.id : undefined
                      })
                    }}
                  >
                    <Zap className="size-3" />
                    {t('components.native-chat.boardRelay.fork', 'Run separately')}
                  </Button>
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={() => requestRelayAction({ type: 'add', taskId })}
        >
          <Plus className="size-3" />
          {t('components.native-chat.boardRelay.add', 'Add')}
        </Button>
      </div>
    </div>
  )
}
