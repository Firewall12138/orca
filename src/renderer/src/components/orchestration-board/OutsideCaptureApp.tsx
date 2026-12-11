import { X } from 'lucide-react'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import type { RichAttachment } from '../../../../shared/orchestration-board/orchestration-board-types'
import { InboxCaptureBox } from './InboxCaptureBox'

/** Pure standalone capture window shown outside Orca when enabled: zero card list, zero model picker. */
export function OutsideCaptureApp(): React.JSX.Element {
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
  }

  return (
    <div className="flex h-screen w-screen flex-col border border-floating-border bg-card p-2.5 text-card-foreground select-none">
      <div
        className="mb-1.5 flex items-center justify-between text-2xs text-muted-foreground"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="font-medium text-foreground">Orca 快速捕获</span>
        <button
          type="button"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="rounded p-0.5 hover:bg-accent hover:text-foreground"
          aria-label="关闭快速捕获"
          onClick={() => void window.api.orchestrationBoard.setOutsideCapture(false)}
        >
          <X className="size-3.5" />
        </button>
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
