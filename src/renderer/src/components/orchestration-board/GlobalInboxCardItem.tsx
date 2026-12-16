import { Check, Loader2, Play, Plus, RotateCw, Trash2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { StagingCard } from '../../../../shared/orchestration-board/orchestration-board-types'

type GlobalInboxCardItemProps = {
  card: StagingCard
  onAssignCard: (cardId: string, requirementId: string | null) => Promise<void>
  onDropCardOnCard: (sourceCardId: string, targetCard: StagingCard) => void
  onCreateReqFromCard: (card: StagingCard) => Promise<void>
  onDeleteCard: (cardId: string) => Promise<void>
  onReclassifyCard?: (cardId: string) => Promise<void>
  onDispatchCard?: (card: StagingCard, requirementId?: string | null) => Promise<void>
}

export function GlobalInboxCardItem({
  card,
  onAssignCard,
  onDropCardOnCard,
  onCreateReqFromCard,
  onDeleteCard,
  onReclassifyCard,
  onDispatchCard
}: GlobalInboxCardItemProps): React.JSX.Element {
  const [dispatching, setDispatching] = useState(false)

  const handleDispatch = async (targetRequirementId?: string | null) => {
    if (!onDispatchCard || dispatching) {
      return
    }
    setDispatching(true)
    try {
      await onDispatchCard(card, targetRequirementId)
    } finally {
      setDispatching(false)
    }
  }

  return (
    <div
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-orca-staging', card.id)
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-orca-staging')) {
          event.preventDefault()
        }
      }}
      onDrop={(event) => {
        const sourceId = event.dataTransfer.getData('application/x-orca-staging')
        if (sourceId && sourceId !== card.id) {
          event.preventDefault()
          onDropCardOnCard(sourceId, card)
        }
      }}
      className="group flex cursor-grab flex-col gap-1.5 rounded-lg border border-border/80 bg-background p-2.5 transition-colors hover:bg-accent/40 active:cursor-grabbing"
    >
      <div className="flex items-start justify-between gap-1.5">
        <span className="min-w-0 flex-1 break-words text-xs font-medium leading-4 text-foreground">
          {card.title}
        </span>
        <button
          type="button"
          className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive group-hover:inline-flex"
          aria-label="删除待办卡片"
          onClick={() => void onDeleteCard(card.id)}
        >
          <Trash2 className="size-3" />
        </button>
      </div>

      {card.summary || (card.body && card.body !== card.title) ? (
        <p className="line-clamp-2 text-2xs text-muted-foreground" title={card.body}>
          {card.summary || card.body}
        </p>
      ) : null}

      {card.attachments.length > 0 ? (
        <span className="font-mono text-3xs text-muted-foreground">
          附件 {card.attachments.length} 项
        </span>
      ) : null}

      <div className="flex items-center justify-between gap-1 pt-0.5 text-3xs">
        {card.pendingMiku || dispatching ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-2.5 animate-spin" />
            {dispatching ? 'Miku 派单开工中...' : 'Miku 深度研判中...'}
          </span>
        ) : card.requirementId !== null ? (
          <>
            <span className="text-muted-foreground">已归类 · 待开工</span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-3xs text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => void onAssignCard(card.id, null)}
              >
                <Undo2 className="size-2.5" />
                退回
              </button>
              {onDispatchCard ? (
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-primary px-1.5 py-0.5 text-3xs font-medium text-primary-foreground hover:opacity-90"
                  onClick={() => void handleDispatch(card.requirementId)}
                >
                  <Play className="size-2.5" />
                  派给 Miku 开工
                </button>
              ) : null}
            </div>
          </>
        ) : card.classifying ? (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-2.5 animate-spin" />
            GUMI 预分流整理中...
          </span>
        ) : card.suggestion ? (
          <>
            <span className="truncate text-muted-foreground" title={card.suggestion.reason}>
              GUMI 建议 -&gt; {card.suggestion.requirementName}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-secondary px-1.5 py-0.5 text-3xs text-secondary-foreground hover:bg-accent"
                onClick={() => void onAssignCard(card.id, card.suggestion!.requirementId)}
              >
                <Check className="size-2.5" />
                采纳
              </button>
              {onDispatchCard ? (
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-primary px-1.5 py-0.5 text-3xs font-medium text-primary-foreground hover:opacity-90"
                  onClick={() => void handleDispatch(card.suggestion!.requirementId)}
                >
                  <Play className="size-2.5" />
                  开工
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <span className="text-muted-foreground">未匹配现有需求</span>
            <div className="flex shrink-0 items-center gap-1">
              {onReclassifyCard ? (
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-3xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => void onReclassifyCard(card.id)}
                >
                  <RotateCw className="size-2.5" />
                  重新识别
                </button>
              ) : null}
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-3xs text-foreground hover:bg-accent"
                onClick={() => void onCreateReqFromCard(card)}
              >
                <Plus className="size-2.5" />
                新建需求
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
