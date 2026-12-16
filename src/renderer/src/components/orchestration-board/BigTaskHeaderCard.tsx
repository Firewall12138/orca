import { ChevronRight, GripVertical, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type {
  BigTaskItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import {
  countSubtasksByColumn,
  formatEngineFullTitle,
  formatEngineShortLabel,
  resolveNextSpareVisible
} from './orchestration-board-display'

type BigTaskHeaderCardProps = {
  bigTask: BigTaskItem
  subtasks: readonly SubtaskItem[]
  dense?: boolean
  onSelectBigTask: (bigTask: BigTaskItem) => void
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onHighlightMerge: (active: boolean) => void
  onDropSubtaskOnBigTask: (subtaskId: string, targetBigTask: BigTaskItem) => void
  onDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => void
}

type KeyedPreviewFact = {
  key: string
  text: string
}

function buildPreviewFacts(facts: readonly string[]): KeyedPreviewFact[] {
  const seen = new Map<string, number>()
  const result: KeyedPreviewFact[] = []
  for (const text of facts) {
    const count = (seen.get(text) ?? 0) + 1
    seen.set(text, count)
    result.push({ key: `${text}::${count}`, text })
  }
  return result
}

export function BigTaskHeaderCard({
  bigTask,
  subtasks,
  dense = false,
  onSelectBigTask,
  onQuickAddSubtask,
  onHighlightMerge,
  onDropSubtaskOnBigTask,
  onDropStagingOnBigTask
}: BigTaskHeaderCardProps): React.JSX.Element {
  const middleRef = useRef<HTMLDivElement | null>(null)
  const [spareHeight, setSpareHeight] = useState(0)
  const [showSpareContent, setShowSpareContent] = useState(false)

  useEffect(() => {
    const el = middleRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = () => {
      const next = Math.floor(el.clientHeight)
      setSpareHeight((prev) => (Math.abs(prev - next) <= 1 ? prev : next))
      setShowSpareContent((prev) => {
        const nextVisible = resolveNextSpareVisible(prev, next)
        return prev === nextVisible ? prev : nextVisible
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const counts = useMemo(() => countSubtasksByColumn(subtasks), [subtasks])
  const previewFacts = useMemo(() => buildPreviewFacts(bigTask.pinnedFacts), [bigTask.pinnedFacts])

  const statusItems = useMemo(() => {
    const items: { key: string; label: string; count: number; dotClass: string }[] = []
    if (counts.running > 0) {
      items.push({
        key: 'running',
        label: '进行',
        count: counts.running,
        dotClass: 'bg-agent-working'
      })
    }
    if (counts.attention > 0) {
      items.push({
        key: 'attention',
        label: '介入',
        count: counts.attention,
        dotClass: 'bg-agent-question'
      })
    }
    if (counts.waiting > 0) {
      items.push({
        key: 'waiting',
        label: '等待',
        count: counts.waiting,
        dotClass: 'bg-muted-foreground/50'
      })
    }
    if (counts.reviewing > 0) {
      items.push({
        key: 'reviewing',
        label: '待验',
        count: counts.reviewing,
        dotClass: 'bg-foreground/75'
      })
    }
    if (counts.done > 0) {
      items.push({
        key: 'done',
        label: '完成',
        count: counts.done,
        dotClass: 'bg-muted-foreground/30'
      })
    }
    return items
  }, [counts])

  const showStatusBreakdown =
    showSpareContent && counts.total > 0 && (previewFacts.length === 0 || spareHeight >= 124)
  const statusBlockCost = showStatusBreakdown ? 42 : 0
  const factsBudget = Math.max(0, spareHeight - statusBlockCost - 24)
  const generousFacts =
    previewFacts.length > 0 && previewFacts.length <= 2 && factsBudget >= previewFacts.length * 64
  const perFactHeight = generousFacts ? 60 : 36
  const maxVisibleFacts =
    showSpareContent && previewFacts.length > 0
      ? Math.max(1, Math.floor(factsBudget / perFactHeight))
      : 0
  const visibleFacts = previewFacts.slice(0, maxVisibleFacts)
  const hiddenFactCount = Math.max(0, previewFacts.length - visibleFacts.length)
  const showEmptyFactHint =
    showSpareContent && previewFacts.length === 0 && spareHeight - statusBlockCost >= 54

  return (
    <div
      role="button"
      tabIndex={0}
      data-big-task-card={bigTask.id}
      onClick={() => onSelectBigTask(bigTask)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelectBigTask(bigTask)
        }
      }}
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
      className={cn(
        'group/bt flex h-full cursor-pointer flex-col gap-2 rounded-lg border border-border/80 bg-card text-left transition-colors hover:border-ring/50 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        dense ? 'p-2' : 'p-2.5'
      )}
    >
      <div className="flex shrink-0 flex-col gap-1.5">
        <div className="flex items-start gap-1">
          <GripVertical className="mt-0.5 size-3.5 shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing" />
          <span className="min-w-0 flex-1 break-words text-xs font-semibold leading-4 text-foreground">
            {bigTask.title}
          </span>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`向 ${bigTask.title} 新增小任务`}
            onClick={(event) => {
              event.stopPropagation()
              onQuickAddSubtask(bigTask)
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>

        <div
          className="flex min-h-5 items-center gap-1.5 font-mono text-3xs text-muted-foreground"
          title={formatEngineFullTitle(bigTask.defaultEngine)}
        >
          <span className="min-w-0 flex-1 truncate">
            {formatEngineShortLabel(bigTask.defaultEngine)}
          </span>
          {bigTask.pinnedFacts.length > 0 && visibleFacts.length === 0 ? (
            <span className="shrink-0 rounded-full bg-muted px-1.5 leading-4 tabular-nums">
              定论 {bigTask.pinnedFacts.length}
            </span>
          ) : null}
          <span className="inline-flex shrink-0 items-center text-muted-foreground/70 transition-colors group-hover/bt:text-foreground">
            <ChevronRight className="size-3" />
          </span>
        </div>
      </div>

      {/* Adaptive spare-space container: zero extra height on short rows, fills tall rows with pinned facts and progress. */}
      <div ref={middleRef} className="relative min-h-0 flex-1 overflow-hidden">
        {showSpareContent ? (
          <div className="absolute inset-0 flex flex-col gap-2 overflow-hidden border-t border-border/50 pt-2">
            {visibleFacts.length > 0 ? (
              <div className="flex min-h-0 flex-col gap-1">
                <div className="flex items-center justify-between text-3xs text-muted-foreground">
                  <span className="font-medium">置顶定论</span>
                  <span className="font-mono tabular-nums">{previewFacts.length}</span>
                </div>
                <div className="flex flex-col gap-1">
                  {visibleFacts.map((fact) => (
                    <p
                      key={fact.key}
                      className={cn(
                        'break-words border-l-2 border-border pl-1.5 text-3xs leading-4 text-muted-foreground',
                        generousFacts ? 'line-clamp-4' : 'line-clamp-2'
                      )}
                    >
                      {fact.text}
                    </p>
                  ))}
                  {hiddenFactCount > 0 ? (
                    <span className="pl-1.5 text-3xs text-muted-foreground/80">
                      +{hiddenFactCount} 条，点击查看全部
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showStatusBreakdown ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-3xs text-muted-foreground">
                  <span>任务态势</span>
                  <span className="font-mono tabular-nums">共 {counts.total} 项</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-3xs text-muted-foreground">
                  {statusItems.map((item) => (
                    <span key={item.key} className="inline-flex items-center gap-1 tabular-nums">
                      <span className={cn('size-1.5 rounded-full', item.dotClass)} />
                      <span>
                        {item.label} {item.count}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {showEmptyFactHint ? (
              <span className="text-3xs text-muted-foreground/75">
                点击查看全部小任务和置顶定论
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
