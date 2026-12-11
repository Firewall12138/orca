import { Check, Clock, ExternalLink, Inbox } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type {
  OrchestrationBoardState,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'

type FocusOverviewSectionProps = {
  state: OrchestrationBoardState
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  onCompleteSubtask: (subtaskId: string) => Promise<void>
  onOpenInbox: () => void
  onOpenWaits: () => void
}

/** Cross-worktree daily focus overview: surfaces only items needing human review or decision. */
export function FocusOverviewSection({
  state,
  onSelectSubtask,
  onOpenSession,
  onCompleteSubtask,
  onOpenInbox,
  onOpenWaits
}: FocusOverviewSectionProps): React.JSX.Element {
  const reqNameById = new Map(state.requirements.map((r) => [r.id, r.name]))
  const attentionTasks = state.subtasks.filter(
    (s) => s.status === 'awaiting_reply' || s.status === 'blocked'
  )
  const reviewingTasks = state.subtasks.filter((s) => s.status === 'reviewing')
  const readyWaits = state.externalWaits.filter((w) => w.status === 'ready')
  const unsortedStaging = state.stagingCards.filter((c) => c.requirementId === null)

  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="grid grid-cols-4 gap-2.5">
        <div className="rounded-lg border border-border bg-card p-3">
          <span className="text-2xs text-muted-foreground">需我介入</span>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {attentionTasks.length}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-card p-3">
          <span className="text-2xs text-muted-foreground">待验收</span>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {reviewingTasks.length}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenWaits}
          className="rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-accent/40"
        >
          <span className="flex items-center gap-1 text-2xs text-muted-foreground">
            <Clock className="size-3" />
            外部等待已就绪
          </span>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {readyWaits.length}
          </p>
        </button>
        <button
          type="button"
          onClick={onOpenInbox}
          className="rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-accent/40"
        >
          <span className="flex items-center gap-1 text-2xs text-muted-foreground">
            <Inbox className="size-3" />
            待分拣卡片
          </span>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            {unsortedStaging.length}
          </p>
        </button>
      </div>

      {[
        { heading: '需我介入（阻断 / 待回复）', items: attentionTasks },
        { heading: '待验收确认', items: reviewingTasks }
      ].map((section) => (
        <section key={section.heading} className="flex flex-col gap-2">
          <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {section.heading} ({section.items.length})
          </h3>
          {section.items.length === 0 ? (
            <p className="rounded-lg border border-border/60 bg-muted/20 px-3 py-4 text-xs text-muted-foreground">
              当前无待处理事项
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {section.items.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2"
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => onSelectSubtask(task)}
                  >
                    <span className="font-mono text-2xs text-muted-foreground">#{task.seq}</span>
                    <span className="truncate text-xs font-medium text-foreground">
                      {task.title}
                    </span>
                    <Badge variant="compactMuted" className="shrink-0">
                      {reqNameById.get(task.requirementId) ?? '需求'}
                    </Badge>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => onOpenSession(task)}
                    >
                      <ExternalLink className="size-3" />
                      打开对话
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => void onCompleteSubtask(task.id)}
                    >
                      <Check className="size-3" />
                      确认完成
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
