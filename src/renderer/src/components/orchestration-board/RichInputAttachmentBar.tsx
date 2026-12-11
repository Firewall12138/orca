import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/class-names'
import type { RichAttachment } from '../../../../shared/orchestration-board/orchestration-board-types'

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

const MAX_INLINE_READ_BYTES = 12 * 1024 * 1024

function resolveNativeFilePath(file: File): string | undefined {
  try {
    const fsApi = window.api?.fs
    const getPath = fsApi && 'getPathForFile' in fsApi ? fsApi.getPathForFile : undefined
    const resolved = getPath?.(file)?.trim()
    return resolved || undefined
  } catch {
    return undefined
  }
}

export async function ingestFilesToAttachments(
  files: FileList | File[]
): Promise<RichAttachment[]> {
  const list = [...files].slice(0, 6)
  const saved: RichAttachment[] = []
  for (const file of list) {
    const kind: 'image' | 'file' = file.type.startsWith('image/') ? 'image' : 'file'
    const nativePath = resolveNativeFilePath(file)
    const fallbackName =
      file.name ||
      nativePath?.replace(/\/+$/, '').split('/').at(-1) ||
      (kind === 'image' ? 'pasted-image.png' : 'attachment.bin')
    if (file.size <= MAX_INLINE_READ_BYTES) {
      try {
        const dataUrl = await readFileAsDataUrl(file)
        const item = await window.api.orchestrationBoard.saveAttachment({
          name: fallbackName,
          mimeType: file.type || 'application/octet-stream',
          dataUrl,
          kind
        })
        saved.push(nativePath && kind === 'file' ? { ...item, path: nativePath } : item)
        continue
      } catch {
        // Finder folder or unreadable file: fall back to native OS path below.
      }
    }
    if (nativePath) {
      saved.push({
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        name: fallbackName,
        mimeType: file.type || 'application/octet-stream',
        path: nativePath,
        sizeBytes: file.size || undefined
      })
    }
  }
  return saved
}

type RichInputAttachmentBarProps = {
  text: string
  onTextChange: (next: string) => void
  attachments: readonly RichAttachment[]
  onAttachmentsChange: (next: RichAttachment[]) => void
  placeholder?: string
  rows?: number
  onSubmitShortcut?: () => void
  className?: string
}

export function RichInputAttachmentBar({
  text,
  onTextChange,
  attachments,
  onAttachmentsChange,
  placeholder = '输入说明、直接 Cmd+V 粘贴截图或拖入文件...',
  rows = 3,
  onSubmitShortcut,
  className
}: RichInputAttachmentBarProps): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const appendFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) {
      return
    }
    const added = await ingestFilesToAttachments(files)
    if (added.length > 0) {
      onAttachmentsChange([...attachments, ...added])
    }
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-border bg-input/40 p-2 transition-colors focus-within:border-ring',
        className
      )}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer.files?.length) {
          void appendFiles(event.dataTransfer.files)
        }
      }}
    >
      <Textarea
        value={text}
        rows={rows}
        variant="composite"
        placeholder={placeholder}
        onChange={(event) => onTextChange(event.target.value)}
        onPaste={(event) => {
          const items = event.clipboardData?.files
          if (items && items.length > 0) {
            event.preventDefault()
            void appendFiles(items)
          }
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && onSubmitShortcut) {
            event.preventDefault()
            onSubmitShortcut()
          }
        }}
      />

      {attachments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((att) => (
            <span
              key={att.id}
              className="inline-flex max-w-[180px] items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 text-2xs text-foreground"
            >
              {att.kind === 'image' && att.previewDataUrl ? (
                <img
                  src={att.previewDataUrl}
                  alt={att.name}
                  className="size-4 shrink-0 rounded-xs object-cover"
                />
              ) : att.kind === 'image' ? (
                <ImageIcon className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <FileText className="size-3 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate">{att.name}</span>
              <button
                type="button"
                className="ml-0.5 rounded-xs text-muted-foreground hover:text-foreground"
                aria-label={`移除 ${att.name}`}
                onClick={() =>
                  onAttachmentsChange(attachments.filter((item) => item.id !== att.id))
                }
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-between pt-0.5">
        <span className="text-3xs text-muted-foreground">支持粘贴图片与文件拖放</span>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip className="size-3" />
          添加附件
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files?.length) {
              void appendFiles(event.target.files)
            }
            event.target.value = ''
          }}
        />
      </div>
    </div>
  )
}
