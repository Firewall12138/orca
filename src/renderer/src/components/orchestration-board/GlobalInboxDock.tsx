import { ExternalLink, Inbox, LayoutGrid, Play, Send, Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
import { resolveDirectDispatchButtonPresentation } from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  OrchestrationBoardState,
  RichAttachment,
  StagingCard
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { GlobalInboxCardItem } from './GlobalInboxCardItem'
import { InboxCaptureBox } from './InboxCaptureBox'
import { TOGGLE_ORCHESTRATION_BOARD_EVENT } from './orchestration-board-events'
import { ingestFilesToAttachments } from './RichInputAttachmentBar'

type GlobalInboxDockProps = {
  open: boolean
  boardOpen?: boolean
  elevated?: boolean
  onFocusSurface?: () => void
  onOpenChange: (open: boolean) => void
  state: OrchestrationBoardState
  onAddCard: (input: {
    text: string
    attachments?: RichAttachment[]
    source?: StagingCard['source']
    requirementId?: string | null
  }) => Promise<unknown>
  onDispatchTextToMiku: (input: { text: string; attachments: RichAttachment[] }) => Promise<void>
  onAssignCard: (cardId: string, requirementId: string | null) => Promise<void>
  onAcceptAllRecognized: () => Promise<void>
  onDropCardOnMiku: (card: StagingCard) => void
  onDropCardOnCard: (sourceCardId: string, targetCard: StagingCard) => void
  onCreateReqFromCard: (card: StagingCard) => Promise<void>
  onDeleteCard: (cardId: string) => Promise<void>
  onReclassifyCard?: (cardId: string) => Promise<void>
  onDispatchCard?: (card: StagingCard, requirementId?: string | null) => Promise<void>
  onToggleOutsideCapture: (enabled: boolean) => Promise<void>
}

/** Physically decoupled right-edge Inbox Dock: closed edge is a live OS Dropzone; open panel has vertical tabs + stationary zero-teleport cards. */
export function GlobalInboxDock({
  open,
  boardOpen = false,
  elevated = false,
  onFocusSurface,
  onOpenChange,
  state,
  onAddCard,
  onDispatchTextToMiku,
  onAssignCard,
  onAcceptAllRecognized,
  onDropCardOnMiku,
  onDropCardOnCard,
  onCreateReqFromCard,
  onDeleteCard,
  onReclassifyCard,
  onDispatchCard,
  onToggleOutsideCapture
}: GlobalInboxDockProps): React.JSX.Element | null {
  const [activeTab, setActiveTab] = useState<'unsorted' | string>('unsorted')
  const [edgeDragOver, setEdgeDragOver] = useState(false)
  const [hoveredTab, setHoveredTab] = useState<string | null>(null)
  const [batchDispatching, setBatchDispatching] = useState(false)
  const inboxShortcut = useOptionalShortcutLabel('orchestrationInbox.toggle')
  const directPresentation = resolveDirectDispatchButtonPresentation(state.botConfig)

  const unsortedCount = state.stagingCards.filter((card) => card.requirementId === null).length
  const recognizedCount = state.stagingCards.filter(
    (card) =>
      card.requirementId === null &&
      card.suggestion &&
      state.requirements.some((req) => req.id === card.suggestion?.requirementId)
  ).length

  const visibleCards = state.stagingCards.filter((card) =>
    activeTab === 'unsorted' ? card.requirementId === null : card.requirementId === activeTab
  )
  const startableVisibleCards =
    activeTab !== 'unsorted' ? visibleCards.filter((card) => !card.pendingMiku) : []

  const handleStartAllInTab = async () => {
    if (!onDispatchCard || batchDispatching || startableVisibleCards.length === 0) {
      return
    }
    setBatchDispatching(true)
    try {
      for (const card of startableVisibleCards) {
        await onDispatchCard(card, card.requirementId)
      }
    } finally {
      setBatchDispatching(false)
    }
  }

  const handleExternalDrop = async (event: React.DragEvent) => {
    event.preventDefault()
    setEdgeDragOver(false)
    const files = event.dataTransfer.files
    const plainText = event.dataTransfer.getData('text/plain')?.trim() ?? ''
    const attachments = files && files.length > 0 ? await ingestFilesToAttachments(files) : []
    if (!plainText && attachments.length === 0) {
      return
    }
    await onAddCard({
      text: plainText || `拖入 ${attachments.length} 个文件`,
      attachments,
      source: 'dropzone',
      requirementId: null
    })
    toast.success('已收入待办收件箱（待分拣）')
  }

  if (!open) {
    if (state.floatingTriggersEnabled === false) {
      return null
    }
    return (
      <div
        data-orchestration-inbox-edge
        onDragOver={(event) => {
          event.preventDefault()
          setEdgeDragOver(true)
        }}
        onDragLeave={() => setEdgeDragOver(false)}
        onDrop={(event) => void handleExternalDrop(event)}
        className="fixed top-1/2 right-0 z-[46] flex -translate-y-1/2 flex-col items-end gap-1.5"
      >
        {!boardOpen ? (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent(TOGGLE_ORCHESTRATION_BOARD_EVENT))}
            className="flex flex-col items-center gap-1 rounded-l-lg border border-r-0 border-floating-border bg-card px-1.5 py-2.5 text-muted-foreground shadow-floating transition-colors hover:bg-accent hover:text-foreground"
            aria-label="打开多需求编排看板"
          >
            <LayoutGrid className="size-3.5" />
            <span className="text-3xs font-medium [writing-mode:vertical-rl]">看板</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          title={inboxShortcut ? `待办收件箱 (${inboxShortcut})` : '待办收件箱'}
          className={cn(
            'flex flex-col items-center gap-1.5 rounded-l-lg border border-r-0 border-floating-border bg-card px-1.5 py-3 text-muted-foreground shadow-floating transition-colors hover:bg-accent hover:text-foreground',
            edgeDragOver && 'border-ring bg-accent px-2.5 text-foreground ring-1 ring-ring'
          )}
          aria-label="打开待办收件箱（支持直接拖入文件或图片）"
        >
          <Inbox className="size-3.5" />
          <span className="text-3xs font-medium [writing-mode:vertical-rl]">
            {edgeDragOver ? '松手入待办' : '待办'}
          </span>
          {state.stagingCards.length > 0 ? (
            <span className="rounded-full bg-secondary px-1 font-mono text-3xs tabular-nums text-secondary-foreground">
              {state.stagingCards.length}
            </span>
          ) : null}
        </button>
      </div>
    )
  }

  return (
    <aside
      data-orchestration-inbox-dock
      onPointerDownCapture={() => onFocusSurface?.()}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className={cn(
        'fixed top-14 right-0 flex h-[min(78vh,700px)] w-[min(476px,calc(100vw-24px))] flex-col overflow-hidden rounded-l-xl border border-r-0 border-floating-border bg-card text-card-foreground shadow-floating',
        elevated ? 'z-[48]' : 'z-[46]'
      )}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-xs font-semibold text-foreground">待办收件箱</span>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          onClick={() => window.dispatchEvent(new CustomEvent(TOGGLE_ORCHESTRATION_BOARD_EVENT))}
        >
          <LayoutGrid className="size-3" />
          看板
        </Button>
        {activeTab !== 'unsorted' && startableVisibleCards.length > 0 && onDispatchCard ? (
          <Button
            type="button"
            variant="default"
            size="xs"
            disabled={batchDispatching}
            className="ml-auto"
            onClick={() => void handleStartAllInTab()}
          >
            <Play className="size-3" />
            {batchDispatching ? '派单中...' : `一键开工 (${startableVisibleCards.length})`}
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={recognizedCount === 0}
            className="ml-auto"
            onClick={() => void onAcceptAllRecognized()}
          >
            <Sparkles className="size-3" />
            一键分配已识别 ({recognizedCount})
          </Button>
        )}
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label="收起待办收件箱"
          onClick={() => onOpenChange(false)}
        >
          <X className="size-3.5" />
        </Button>
      </header>

      <div className="border-b border-border bg-muted/15 p-2.5">
        <InboxCaptureBox
          compact
          directLabel={directPresentation.label}
          directTooltip={directPresentation.tooltip}
          onSaveToStaging={async ({ text, attachments }) => {
            await onAddCard({
              text,
              attachments,
              source: 'local',
              requirementId: activeTab === 'unsorted' ? null : activeTab
            })
            toast.success('已存入待办')
          }}
          onDispatchToMiku={onDispatchTextToMiku}
        />
        <div className="mt-2 flex items-center justify-between gap-2 text-3xs text-muted-foreground">
          <span className="truncate">macOS 全局桌面浮窗（切出 Orca 自动悬浮）</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {state.outsideCaptureEnabled ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => {
                  void window.api.orchestrationBoard.revealOutsideCapture(false)
                  toast.info('已唤出桌面浮窗，切到其他应用时也会悬浮在右侧边缘')
                }}
              >
                <ExternalLink className="size-3" />
                唤出浮窗
              </Button>
            ) : null}
            <Switch
              checked={state.outsideCaptureEnabled}
              onCheckedChange={(checked) => void onToggleOutsideCapture(checked)}
              aria-label="启用 macOS 全局桌面捕获浮窗"
            />
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-[176px] shrink-0 flex-col border-r border-border bg-muted/20">
          <nav className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
            <button
              type="button"
              data-current={activeTab === 'unsorted' ? 'true' : undefined}
              onClick={() => setActiveTab('unsorted')}
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('application/x-orca-staging')) {
                  event.preventDefault()
                  setHoveredTab('unsorted')
                }
              }}
              onDragLeave={() => setHoveredTab(null)}
              onDrop={(event) => {
                setHoveredTab(null)
                const id = event.dataTransfer.getData('application/x-orca-staging')
                if (id) {
                  event.preventDefault()
                  void onAssignCard(id, null)
                }
              }}
              className={cn(
                'flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-2xs transition-colors hover:bg-accent',
                activeTab === 'unsorted' && 'bg-accent font-medium text-foreground',
                hoveredTab === 'unsorted' && 'ring-1 ring-ring'
              )}
            >
              <span className="min-w-0 flex-1 truncate">待分拣</span>
              <span className="shrink-0 font-mono text-3xs tabular-nums text-muted-foreground">
                {unsortedCount}
              </span>
            </button>

            {state.requirements.map((req) => {
              const count = state.stagingCards.filter((c) => c.requirementId === req.id).length
              const fullTitle =
                req.repoName && req.repoName !== req.name
                  ? `${req.repoName} / ${req.name}`
                  : req.name
              return (
                <button
                  key={req.id}
                  type="button"
                  title={fullTitle}
                  data-current={activeTab === req.id ? 'true' : undefined}
                  onClick={() => setActiveTab(req.id)}
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes('application/x-orca-staging')) {
                      event.preventDefault()
                      setHoveredTab(req.id)
                    }
                  }}
                  onDragLeave={() => setHoveredTab(null)}
                  onDrop={(event) => {
                    setHoveredTab(null)
                    const id = event.dataTransfer.getData('application/x-orca-staging')
                    if (id) {
                      event.preventDefault()
                      void onAssignCard(id, req.id)
                    }
                  }}
                  className={cn(
                    'flex w-full min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                    activeTab === req.id && 'bg-accent font-medium text-foreground',
                    hoveredTab === req.id && 'ring-1 ring-ring'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{req.name}</span>
                  <span className="shrink-0 font-mono text-3xs tabular-nums">{count}</span>
                </button>
              )
            })}
          </nav>

          <div className="shrink-0 border-t border-border p-2">
            <div
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('application/x-orca-staging')) {
                  event.preventDefault()
                  setHoveredTab('miku')
                }
              }}
              onDragLeave={() => setHoveredTab(null)}
              onDrop={(event) => {
                setHoveredTab(null)
                const id = event.dataTransfer.getData('application/x-orca-staging')
                const found = state.stagingCards.find((c) => c.id === id)
                if (found) {
                  event.preventDefault()
                  onDropCardOnMiku(found)
                }
              }}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-md border border-dashed border-border px-2 py-2 text-center text-2xs text-muted-foreground transition-colors',
                hoveredTab === 'miku' && 'border-ring bg-accent text-foreground'
              )}
              title={directPresentation.tooltip}
            >
              <Send className="size-3 shrink-0" />
              <span>{directPresentation.dropLabel}</span>
            </div>
          </div>
        </div>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
          {visibleCards.length === 0 ? (
            <p className="py-10 text-center text-2xs text-muted-foreground">
              当前分组暂无待办卡片，可直接粘贴、拖入文件或从飞书转发。
            </p>
          ) : (
            visibleCards.map((card) => (
              <GlobalInboxCardItem
                key={card.id}
                card={card}
                onAssignCard={onAssignCard}
                onDropCardOnCard={onDropCardOnCard}
                onCreateReqFromCard={onCreateReqFromCard}
                onDeleteCard={onDeleteCard}
                onReclassifyCard={onReclassifyCard}
                onDispatchCard={onDispatchCard}
              />
            ))
          )}
        </div>
      </div>
    </aside>
  )
}
