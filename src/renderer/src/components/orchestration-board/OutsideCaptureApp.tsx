import { Inbox, LayoutGrid, Minimize2 } from 'lucide-react'
import { useEffect, useState } from 'react'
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

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    void window.api.orchestrationBoard
      .getState()
      .then((s) => setStagingCount(s.stagingCards.length))
    const unsubscribe = window.api.orchestrationBoard.onStateChanged((s) =>
      setStagingCount(s.stagingCards.length)
    )
    return unsubscribe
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
    const plainText = event.dataTransfer.getData('text/plain')?.trim() ?? ''
    const attachments = files && files.length > 0 ? await ingestFilesToAttachments(files) : []
    if (!plainText && attachments.length === 0) {
      return
    }
    await pushCard({ text: plainText || `拖入 ${attachments.length} 个文件`, attachments }, false)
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
      </div>
    )
  }

  return (
    <div className="flex h-screen w-screen flex-col rounded-xl border border-floating-border bg-card p-3 text-card-foreground shadow-floating select-none">
      <div
        className="mb-2 flex items-center justify-between gap-2 text-2xs text-muted-foreground"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="font-medium text-foreground">Orca 快速捕获</span>
        <div
          className="flex items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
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
