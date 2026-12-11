import { Check, Plus, Trash2 } from 'lucide-react'
import type { StagingCard } from '../../../../shared/orchestration-board/orchestration-board-types'

type GlobalInboxCardItemProps = {
  card: StagingCard
  onAssignCard: (cardId: string, requirementId: string | null) => Promise<void>
  onDropCardOnCard: (sourceCardId: string, targetCard: StagingCard) => void
  onCreateReqFromCard: (card: StagingCard) => Promise<void>
  onDeleteCard: (cardId: string) => Promise<void>
}

export function GlobalInboxCardItem({
  card,
  onAssignCard,
  onDropCardOnCard,
  onCreateReqFromCard,
  onDeleteCard
}: GlobalInboxCardItemProps): React.JSX.Element {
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
        <span className="line-clamp-2 text-xs font-medium leading-4 text-foreground">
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

      {card.body && card.body !== card.title ? (
        <p className="line-clamp-2 text-2xs text-muted-foreground">{card.body}</p>
      ) : null}

      {card.attachments.length > 0 ? (
        <span className="font-mono text-3xs text-muted-foreground">
          附件 {card.attachments.length} 项
        </span>
      ) : null}

      {card.requirementId === null ? (
        <div className="flex items-center justify-between gap-1 pt-0.5 text-3xs">
          {card.classifying ? (
            <span className="text-muted-foreground">GUMI 静默识别中...</span>
          ) : card.suggestion ? (
            <>
              <span className="truncate text-muted-foreground">
                建议 -&gt; {card.suggestion.requirementName}
              </span>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-secondary px-1.5 py-0.5 text-3xs text-secondary-foreground hover:bg-accent"
                onClick={() => void onAssignCard(card.id, card.suggestion!.requirementId)}
              >
                <Check className="size-2.5" />
                采纳
              </button>
            </>
          ) : (
            <>
              <span className="text-muted-foreground">未匹配现有需求</span>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded border border-border bg-background px-1.5 py-0.5 text-3xs text-foreground hover:bg-accent"
                onClick={() => void onCreateReqFromCard(card)}
              >
                <Plus className="size-2.5" />
                新建需求
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
