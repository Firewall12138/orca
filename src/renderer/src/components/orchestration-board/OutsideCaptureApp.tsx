import { GripHorizontal, Inbox, LayoutGrid, Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { cn } from '@/lib/class-names'
import type { RichAttachment } from '../../../../shared/orchestration-board/orchestration-board-types'
import { InboxCaptureBox } from './InboxCaptureBox'
import { ingestFilesToAttachments } from './RichInputAttachmentBar'

/** System-wide macOS floating panel shown outside Orca: collapsed right-edge Dropzone pill <-> expanded pure capture box. */
export function OutsideCaptureApp(): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [stagingCount, setStagingCount] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const moveDragRef = useRef<{ pointerId: number; lastScreenY: number } | null>(null)

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    void window.api.orchestrationBoard
      .getState()
      .then((s) => setStagingCount(s.stagingCards.length))
    const unsubscribe = window.api.orchestrationBoard.onStateChanged((s) =>
      setStagingCount(s.stagingCards.length)
    )
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExpanded(false)
        void window.api.orchestrationBoard.setCaptureExpanded(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsubscribe()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const toggleExpanded = (next: boolean) => {
    setExpanded(next)
    void window.api.orchestrationBoard.setCaptureExpanded(next)
  }

  const pushCard = async (
    input: { text: string; attachments: RichAttachment[] },
    miku: boolean
  ) => {
    const state = await window.api.orchestrationBoard.getState()
    const now = Date.now()
    const title = (input.text.split('\n').find((l) => l.trim()) || '新待办附件').trim().slice(0, 30)
    const suggestion = await window.api.orchestrationBoard.suggestStaging({
      title,
      body: input.text
    })
    await window.api.orchestrationBoard.replaceState({
      ...state,
      stagingCards: [
        {
          id: `stg-${now.toString(36)}`,
          title: miku ? `[直交 Miku] ${title}` : title,
          body: input.text,
          attachments: input.attachments,
          source: 'dropzone',
          requirementId: null,
          suggestion,
          classifying: false,
          feishuOrigin: null,
          createdAt: now
        },
        ...state.stagingCards
      ]
    })
    toast.success(miku ? '已直交 Miku 队列' : '已存入待办收件箱')
    toggleExpanded(false)
  }

  const handlePillDrop = async (event: React.DragEvent) => {
    event.preventDefault()
    setDragOver(false)
    const files = event.dataTransfer.files
    const plainText =
      event.dataTransfer.getData('text/plain')?.trim() ||
      event.dataTransfer.getData('text/uri-list')?.trim() ||
      ''
    const attachments = files && files.length > 0 ? await ingestFilesToAttachments(files) : []
    if (!plainText && attachments.length === 0) {
      return
    }
    const summaryText =
      plainText ||
      attachments.map((att) => (att.path ? `${att.name} (${att.path})` : att.name)).join('\n')
    await pushCard({ text: summaryText, attachments }, false)
  }

  const startVerticalMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    moveDragRef.current = { pointerId: event.pointerId, lastScreenY: event.screenY }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveVertical = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = moveDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    const deltaY = event.screenY - drag.lastScreenY
    if (Math.abs(deltaY) < 2) {
      return
    }
    drag.lastScreenY = event.screenY
    void window.api.orchestrationBoard.moveCaptureY(deltaY)
  }

  const endVerticalMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (moveDragRef.current?.pointerId === event.pointerId) {
      moveDragRef.current = null
    }
  }

  if (!expanded) {
    return (
      <div
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => void handlePillDrop(event)}
        className="flex h-screen w-screen flex-col items-end justify-center gap-1.5 bg-transparent pr-0 select-none"
      >
        <div
          role="presentation"
          title="上下拖动调整桌面浮窗高度"
          onPointerDown={startVerticalMove}
          onPointerMove={moveVertical}
          onPointerUp={endVerticalMove}
          onPointerCancel={endVerticalMove}
          className="flex cursor-ns-resize items-center justify-center rounded-l-md border border-r-0 border-floating-border bg-card/90 px-2 py-0.5 text-muted-foreground shadow-floating hover:bg-accent hover:text-foreground"
        >
          <GripHorizontal className="size-3" />
        </div>
        <button
          type="button"
          onClick={() => void window.api.orchestrationBoard.openMainBoard()}
          className="flex flex-col items-center gap-1 rounded-l-lg border border-r-0 border-floating-border bg-card px-2 py-2 text-muted-foreground shadow-floating transition-colors hover:bg-accent hover:text-foreground"
          aria-label="打开 Orca 编排看板"
        >
          <LayoutGrid className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => toggleExpanded(true)}
          className={cn(
            'flex flex-col items-center gap-1 rounded-l-lg border border-r-0 border-floating-border bg-card px-2 py-2.5 text-muted-foreground shadow-floating transition-colors hover:bg-accent hover:text-foreground',
            dragOver && 'border-ring bg-accent text-foreground ring-1 ring-ring'
          )}
          aria-label="展开快速捕获"
        >
          <Inbox className="size-3.5" />
          <span className="text-3xs font-medium [writing-mode:vertical-rl]">
            {dragOver ? '松手' : '待办'}
          </span>
          {stagingCount > 0 ? (
            <span className="rounded-full bg-secondary px-1 font-mono text-3xs tabular-nums text-secondary-foreground">
              {stagingCount}
            </span>
          ) : null}
        </button>
        <Toaster />
      </div>
    )
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => void handlePillDrop(event)}
      className={cn(
        'flex h-screen w-screen flex-col rounded-xl border border-floating-border bg-card p-3 text-card-foreground shadow-floating select-none',
        dragOver && 'border-ring ring-1 ring-ring'
      )}
    >
      <div
        onPointerDown={startVerticalMove}
        onPointerMove={moveVertical}
        onPointerUp={endVerticalMove}
        onPointerCancel={endVerticalMove}
        className="mb-2 flex cursor-ns-resize items-center justify-between gap-2 text-2xs text-muted-foreground"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <GripHorizontal className="size-3.5 text-muted-foreground" />
          Orca 桌面快速捕获
        </span>
        <div className="flex items-center gap-1" onPointerDown={(event) => event.stopPropagation()}>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            onClick={() => void window.api.orchestrationBoard.openMainBoard()}
          >
            <LayoutGrid className="size-3" />
            打开看板
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label="收起为贴边胶囊"
            onClick={() => toggleExpanded(false)}
          >
            <Minimize2 className="size-3.5" />
          </Button>
        </div>
      </div>
      <InboxCaptureBox
        compact
        onSaveToStaging={(payload) => pushCard(payload, false)}
        onDispatchToMiku={(payload) => pushCard(payload, true)}
      />
      <Toaster />
    </div>
  )
}
