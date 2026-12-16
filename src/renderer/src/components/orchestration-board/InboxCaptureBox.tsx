import { Inbox, Send } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { RichAttachment } from '../../../../shared/orchestration-board/orchestration-board-types'
import { RichInputAttachmentBar } from './RichInputAttachmentBar'

type InboxCaptureBoxProps = {
  onSaveToStaging: (input: { text: string; attachments: RichAttachment[] }) => Promise<void> | void
  onDispatchToMiku: (input: { text: string; attachments: RichAttachment[] }) => Promise<void> | void
  directLabel?: string
  directTooltip?: string
  compact?: boolean
  autoFocus?: boolean
  captureWindowPaste?: boolean
}

/** Pure multi-modal capture box shared by both the inside-Orca Inbox Dock and outside-Orca capture widget. */
export function InboxCaptureBox({
  onSaveToStaging,
  onDispatchToMiku,
  directLabel = '直交派单',
  directTooltip,
  compact = false,
  autoFocus = false,
  captureWindowPaste = false
}: InboxCaptureBoxProps): React.JSX.Element {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<RichAttachment[]>([])
  const [submitting, setSubmitting] = useState(false)

  const hasContent = text.trim().length > 0 || attachments.length > 0

  const submit = async (mode: 'staging' | 'miku') => {
    if (!hasContent || submitting) {
      return
    }
    setSubmitting(true)
    try {
      const payload = { text: text.trim(), attachments }
      await (mode === 'staging' ? onSaveToStaging(payload) : onDispatchToMiku(payload))
      setText('')
      setAttachments([])
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <RichInputAttachmentBar
        text={text}
        onTextChange={setText}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        rows={compact ? 2 : 3}
        autoFocus={autoFocus}
        captureWindowPaste={captureWindowPaste}
        placeholder="输入待办、粘贴文字/截图或拖入文件..."
        onSubmitShortcut={() => void submit('staging')}
      />
      <div className="flex items-center justify-end gap-1.5">
        <Button
          type="button"
          variant="secondary"
          size="xs"
          disabled={!hasContent || submitting}
          onClick={() => void submit('staging')}
        >
          <Inbox className="size-3.5" />
          存入待办
        </Button>
        <Button
          type="button"
          variant="default"
          size="xs"
          title={directTooltip}
          disabled={!hasContent || submitting}
          onClick={() => void submit('miku')}
        >
          <Send className="size-3.5" />
          {directLabel}
        </Button>
      </div>
    </div>
  )
}
