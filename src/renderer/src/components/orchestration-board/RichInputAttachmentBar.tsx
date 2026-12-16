import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/class-names'
import { APP_MENU_PASTE_EVENT } from '@/lib/clipboard/menu/app-menu-paste'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { clipboardEventPromptText } from '../../../../shared/native-chat/input/composer/native-chat-clipboard-event'
import type { RichAttachment } from '../../../../shared/orchestration-board/orchestration-board-types'
import { RichInputDictationButton } from './RichInputDictationButton'

const IMAGE_FILE_EXT_RE = /\.(?:avif|bmp|gif|heic|ico|jpe?g|png|svg|tiff?|webp)$/i
const MAX_INLINE_READ_BYTES = 12 * 1024 * 1024
const EXEC_COMMAND_MAX_CHARS = 64_000

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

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

export function extractClipboardFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) {
    return []
  }
  const collected: File[] = []
  const seen = new Set<string>()
  const pushUnique = (file: File | null) => {
    if (!file) {
      return
    }
    const key = `${file.name}:${file.size}:${file.type}:${file.lastModified}`
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    collected.push(file)
  }
  if (data.files) {
    for (const file of Array.from(data.files)) {
      pushUnique(file)
    }
  }
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file') {
        pushUnique(item.getAsFile())
      }
    }
  }
  return collected
}

export async function ingestFilesToAttachments(
  files: FileList | File[]
): Promise<RichAttachment[]> {
  const list = [...files].slice(0, 6)
  const saved: RichAttachment[] = []
  for (const file of list) {
    const nativePath = resolveNativeFilePath(file)
    const isImage =
      file.type.startsWith('image/') || IMAGE_FILE_EXT_RE.test(file.name || nativePath || '')
    const kind: 'image' | 'file' = isImage ? 'image' : 'file'
    const fallbackName =
      file.name ||
      nativePath?.replace(/\/+$/, '').split('/').at(-1) ||
      (kind === 'image' ? 'pasted-image.png' : 'attachment.bin')
    if (file.size <= MAX_INLINE_READ_BYTES) {
      try {
        const dataUrl = await readFileAsDataUrl(file)
        const item = await window.api.orchestrationBoard.saveAttachment({
          name: fallbackName,
          mimeType: file.type || (kind === 'image' ? 'image/png' : 'application/octet-stream'),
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
  autoFocus?: boolean
  captureWindowPaste?: boolean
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
  autoFocus = false,
  captureWindowPaste = false,
  onSubmitShortcut,
  className
}: RichInputAttachmentBarProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [picking, setPicking] = useState(false)

  const textRef = useRef(text)
  textRef.current = text
  const onTextChangeRef = useRef(onTextChange)
  onTextChangeRef.current = onTextChange
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const onAttachmentsChangeRef = useRef(onAttachmentsChange)
  onAttachmentsChangeRef.current = onAttachmentsChange

  useEffect(() => {
    if (!autoFocus) {
      return
    }
    const focusTextarea = () => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement) {
        textareaRef.current?.focus()
      }
    }
    const raf = requestAnimationFrame(() => textareaRef.current?.focus())
    const timer = window.setTimeout(focusTextarea, 80)
    window.addEventListener('focus', focusTextarea)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      window.removeEventListener('focus', focusTextarea)
    }
  }, [autoFocus])

  const insertTextAtCaret = (insertedText: string) => {
    if (!insertedText) {
      return
    }
    const textarea = textareaRef.current
    if (textarea && textarea.isConnected) {
      const wasFocused = document.activeElement === textarea
      textarea.focus()
      if (!wasFocused) {
        const endPos = textarea.value.length
        textarea.setSelectionRange(endPos, endPos)
      }
      const current = textRef.current
      const start = textarea.selectionStart ?? current.length
      const end = textarea.selectionEnd ?? start
      const nextValue = `${current.slice(0, start)}${insertedText}${current.slice(end)}`
      const nextCaret = start + insertedText.length
      if (
        insertedText.length <= EXEC_COMMAND_MAX_CHARS &&
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, insertedText) &&
        textarea.value === nextValue
      ) {
        onTextChangeRef.current(nextValue)
        return
      }
      onTextChangeRef.current(nextValue)
      requestAnimationFrame(() => {
        if (textarea.isConnected) {
          textarea.focus()
          textarea.setSelectionRange(nextCaret, nextCaret)
        }
      })
      return
    }
    onTextChangeRef.current(`${textRef.current}${insertedText}`)
  }

  const appendFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) {
      return
    }
    const added = await ingestFilesToAttachments(files)
    if (added.length > 0) {
      onAttachmentsChangeRef.current([...attachmentsRef.current, ...added])
    } else {
      toast.error('未能读取所选附件，请重试或拖入本地文件')
    }
  }

  const pasteFromNativeClipboard = async (plainTextOnly: boolean): Promise<boolean> => {
    if (isWebClientLocation()) {
      return false
    }
    try {
      const payload = await window.api.orchestrationBoard.readClipboard({ plainTextOnly })
      if (!payload) {
        return false
      }
      if (payload.attachments.length > 0) {
        onAttachmentsChangeRef.current([...attachmentsRef.current, ...payload.attachments])
      }
      if (payload.text) {
        insertTextAtCaret(payload.text)
      } else if (payload.attachments.length > 0) {
        textareaRef.current?.focus()
      }
      return true
    } catch {
      return false
    }
  }

  useEffect(() => {
    const onAppMenuPaste = (event: Event) => {
      if (event.defaultPrevented || isWebClientLocation()) {
        return
      }
      const container = containerRef.current
      const active = document.activeElement
      const ownsFocus = Boolean(
        container && active instanceof Element && container.contains(active)
      )
      const fallbackCapture = captureWindowPaste && (!active || !isEditableTarget(active))
      if (!ownsFocus && !fallbackCapture) {
        return
      }
      event.preventDefault()
      const plainTextOnly = (event as CustomEvent<unknown>).detail === 'paste-and-match-style'
      void pasteFromNativeClipboard(plainTextOnly)
    }
    window.addEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste)
    return () => window.removeEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste)
  }, [captureWindowPaste])

  const handlePickAttachments = async () => {
    if (picking) {
      return
    }
    if (isWebClientLocation()) {
      fileInputRef.current?.click()
      return
    }
    setPicking(true)
    try {
      const picked = await window.api.orchestrationBoard.pickAttachments()
      if (picked === null) {
        fileInputRef.current?.click()
        return
      }
      if (picked.length > 0) {
        onAttachmentsChangeRef.current([...attachmentsRef.current, ...picked])
      }
      textareaRef.current?.focus()
    } catch {
      toast.error('打开附件选择器失败，请重试')
    } finally {
      setPicking(false)
    }
  }

  return (
    <div
      ref={containerRef}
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
        ref={textareaRef}
        value={text}
        rows={rows}
        variant="composite"
        placeholder={placeholder}
        onChange={(event) => onTextChange(event.target.value)}
        onPaste={(event) => {
          const files = extractClipboardFiles(event.clipboardData)
          const rawText = event.clipboardData?.getData('text/plain') ?? ''
          if (files.length > 0) {
            event.preventDefault()
            const promptText = clipboardEventPromptText(event.nativeEvent, true)
            if (promptText) {
              insertTextAtCaret(promptText)
            }
            void appendFiles(files)
            return
          }
          if (!rawText && !isWebClientLocation()) {
            event.preventDefault()
            void pasteFromNativeClipboard(false)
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
        <div className="scrollbar-sleek flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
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
        <span className="text-3xs text-muted-foreground">支持粘贴文字、截图与文件拖放</span>
        <div className="flex items-center gap-1">
          <RichInputDictationButton
            containerRef={containerRef}
            textareaRef={textareaRef}
            onInsertTranscript={insertTextAtCaret}
          />
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={picking}
            onClick={() => void handlePickAttachments()}
          >
            <Paperclip className="size-3" />
            添加附件
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files ? Array.from(event.target.files) : []
            event.target.value = ''
            if (selected.length > 0) {
              void appendFiles(selected)
            }
          }}
        />
      </div>
    </div>
  )
}
