import { GitMerge, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { MergeSuggestionItem } from '../../../../shared/orchestration-board/orchestration-board-types'

export function MergeSuggestionsBanner({
  suggestions,
  onOpenDialog
}: {
  suggestions: readonly MergeSuggestionItem[]
  onOpenDialog: () => void
}): React.JSX.Element {
  const first = suggestions[0]
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-2xs">
      <div className="flex min-w-0 items-center gap-1.5">
        <GitMerge className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium text-foreground">
          合并助手发现当前需求有 {suggestions.length} 组可合并任务
        </span>
        {first ? (
          <span className="truncate text-muted-foreground">
            （如：{first.sourceLabel} → {first.targetLabel}）
          </span>
        ) : null}
      </div>
      <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={onOpenDialog}>
        查看并处理
      </Button>
    </div>
  )
}

export function UnlinkedSessionsBanner({
  cards,
  firstBigTaskId,
  onAdopt
}: {
  cards: readonly DashboardCard[]
  firstBigTaskId: string
  onAdopt: (card: DashboardCard, bigTaskId: string) => Promise<void>
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-2xs">
      <span className="text-muted-foreground">发现 {cards.length} 个未归类活跃会话：</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
        {cards.slice(0, 3).map((card) => (
          <button
            key={card.paneKey}
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-card px-2 py-0.5 text-3xs text-foreground hover:bg-accent"
            onClick={() => void onAdopt(card, firstBigTaskId)}
          >
            <Plus className="size-2.5" />
            收编「{(card.conversationName || card.task || '会话').slice(0, 16)}」
          </button>
        ))}
      </div>
    </div>
  )
}

export function BoardTrashDropBar({
  hovered,
  onHoverChange,
  onDropSubtask
}: {
  hovered: boolean
  onHoverChange: (hovered: boolean) => void
  onDropSubtask: (subtaskId: string) => void
}): React.JSX.Element {
  return (
    <div
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-orca-subtask')) {
          event.preventDefault()
          onHoverChange(true)
        }
      }}
      onDragLeave={() => onHoverChange(false)}
      onDrop={(event) => {
        onHoverChange(false)
        const subId = event.dataTransfer.getData('application/x-orca-subtask')
        if (subId) {
          event.preventDefault()
          onDropSubtask(subId)
        }
      }}
      className={cn(
        'mx-3 mb-2 flex h-9 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground transition-colors',
        hovered && 'border-destructive bg-destructive/10 text-destructive'
      )}
    >
      <Trash2 className="size-3.5" />
      <span>拖放到此处安全移出看板（完整快照保留在回收站）</span>
    </div>
  )
}
