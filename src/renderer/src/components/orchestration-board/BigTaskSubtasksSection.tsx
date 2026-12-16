import { Clock, ExternalLink, Paperclip } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type {
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  formatEngineFullTitle,
  statusDotClass,
  statusLabel,
  type SubtaskStatusCounts
} from './orchestration-board-display'

type SubtaskFilterKey = 'all' | 'running' | 'attention' | 'waiting' | 'reviewing' | 'done'

function matchesFilter(subtask: SubtaskItem, filter: SubtaskFilterKey): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'attention') {
    return subtask.status === 'awaiting_reply' || subtask.status === 'blocked'
  }
  return subtask.status === filter
}

type BigTaskSubtasksSectionProps = {
  subtasks: readonly SubtaskItem[]
  counts: SubtaskStatusCounts
  externalWaitsBySubtaskId: ReadonlyMap<string, ExternalWaitItem>
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
}

export function BigTaskSubtasksSection({
  subtasks,
  counts,
  externalWaitsBySubtaskId,
  onSelectSubtask,
  onOpenSession
}: BigTaskSubtasksSectionProps): React.JSX.Element {
  const [filter, setFilter] = useState<SubtaskFilterKey>('all')

  const filteredSubtasks = useMemo(
    () =>
      subtasks
        .filter((item) => matchesFilter(item, filter))
        .sort((a, b) => a.queueOrder - b.queueOrder || b.updatedAt - a.updatedAt),
    [filter, subtasks]
  )

  const filterChips: readonly { key: SubtaskFilterKey; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: counts.total },
    { key: 'running', label: '进行中', count: counts.running },
    { key: 'attention', label: '需我介入', count: counts.attention },
    { key: 'waiting', label: '等待中', count: counts.waiting },
    { key: 'reviewing', label: '待验收', count: counts.reviewing },
    { key: 'done', label: '已完成', count: counts.done }
  ]

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          关联小任务 ({subtasks.length})
        </h3>
        <div className="flex flex-wrap items-center gap-1">
          {filterChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilter(chip.key)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-3xs transition-colors',
                filter === chip.key
                  ? 'border-ring bg-accent font-medium text-foreground'
                  : 'border-border/70 bg-background text-muted-foreground hover:text-foreground'
              )}
            >
              <span>{chip.label}</span>
              <span className="font-mono tabular-nums">{chip.count}</span>
            </button>
          ))}
        </div>
      </div>

      {filteredSubtasks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
          当前筛选下没有小任务
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {filteredSubtasks.map((sub) => {
            const wait = externalWaitsBySubtaskId.get(sub.id)
            return (
              <div
                key={sub.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-border/80 bg-background/80 px-3 py-2.5 transition-colors hover:bg-accent/35"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 flex-col gap-1 text-left"
                  onClick={() => onOpenSession(sub)}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      #{sub.seq}
                    </span>
                    <span className="min-w-0 flex-1 break-words text-xs font-medium leading-5 text-foreground">
                      {sub.title}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-3xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <span className={cn('size-1.5 rounded-full', statusDotClass(sub.status))} />
                      {statusLabel(sub.status)}
                    </span>
                    <span className="font-mono">{formatEngineFullTitle(sub.engine)}</span>
                    {sub.status === 'waiting' && sub.queueOrder > 0 ? (
                      <span className="font-mono tabular-nums">排队 #{sub.queueOrder}</span>
                    ) : null}
                    {wait ? (
                      <span className="inline-flex items-center gap-0.5 text-foreground">
                        <Clock className="size-2.5" />
                        等外部：{wait.title}
                      </span>
                    ) : null}
                    {sub.attachments.length > 0 ? (
                      <span className="inline-flex items-center gap-0.5 font-mono">
                        <Paperclip className="size-2.5" />
                        {sub.attachments.length}
                      </span>
                    ) : null}
                  </div>
                  {sub.notes.trim() ? (
                    <p className="line-clamp-2 whitespace-pre-wrap break-words text-2xs text-muted-foreground">
                      {sub.notes}
                    </p>
                  ) : null}
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => onSelectSubtask(sub)}
                  >
                    详情
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onOpenSession(sub)}
                  >
                    <ExternalLink className="size-3" />
                    对话
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
