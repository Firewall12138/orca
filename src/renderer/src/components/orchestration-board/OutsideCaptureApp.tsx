import { EyeOff, GripHorizontal, Inbox, LayoutGrid, Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { DictationController } from '@/components/dictation/DictationController'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { useAppMenuSelectionActions } from '@/hooks/app-commands/useAppMenuSelectionActions'
import { useAppMenuPaste } from '@/hooks/clipboard/menu/useAppMenuPaste'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  normalizeOrchestrationBotConfig,
  resolveDirectDispatchButtonPresentation
} from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  OrchestrationBotConfig,
  RichAttachment
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { InboxCaptureBox } from './InboxCaptureBox'
import { ingestFilesToAttachments } from './RichInputAttachmentBar'

/** System-wide macOS floating panel shown outside Orca: collapsed right-edge Dropzone pill <-> expanded pure capture box. */
export function OutsideCaptureApp(): React.JSX.Element {
  useAppMenuPaste()
  useAppMenuSelectionActions()
  const [expanded, setExpanded] = useState(false)
  const [stagingCount, setStagingCount] = useState(0)
  const [botConfig, setBotConfig] = useState<OrchestrationBotConfig | undefined>(undefined)
  const [dragOver, setDragOver] = useState(false)
  const moveDragRef = useRef<{ pointerId: number; lastScreenY: number } | null>(null)
  const directPresentation = resolveDirectDispatchButtonPresentation(botConfig)

  useEffect(() => {
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
    void useAppStore
      .getState()
      .fetchSettings()
      .catch(() => undefined)
    void window.api.orchestrationBoard
      .getState()
      .then((s) => {
        setStagingCount(s.stagingCards.length)
        setBotConfig(s.botConfig)
      })
      .catch(() => undefined)
    const unsubscribe = window.api.orchestrationBoard.onStateChanged((s) => {
      setStagingCount(s.stagingCards.length)
      setBotConfig(s.botConfig)
    })
    const unsubscribeExpanded = window.api.orchestrationBoard.onCaptureExpandedChanged((next) =>
      setExpanded(next)
    )
    const onResize = () => {
      if (window.innerWidth < 200) {
        setExpanded(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const isCloseChord =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'w'
      if (event.key === 'Escape' || isCloseChord) {
        event.preventDefault()
        setExpanded(false)
        void window.api.orchestrationBoard.setCaptureExpanded(false)
      }
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsubscribe()
      unsubscribeExpanded()
      window.removeEventListener('resize', onResize)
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
    if (miku) {
      const latestConfig = normalizeOrchestrationBotConfig(botConfig)
      if (
        latestConfig.directDispatch.mode === 'bot_chat' &&
        latestConfig.directDispatch.targetBotId
      ) {
        const botRes = await window.api.orchestrationBoard.dispatchToBot({
          botId: latestConfig.directDispatch.targetBotId,
          text: input.text,
          attachments: input.attachments,
          openNewChat: latestConfig.directDispatch.openNewChat,
          focusNewChat: latestConfig.directDispatch.focusNewChat
        })
        if (!botRes.ok) {
          toast.error(botRes.error ?? '直交 Bot 失败')
          return
        }
        toast.success(
          botRes.openedNewChat
            ? `已为「${botRes.botName ?? 'Bot'}」开启新对话并发送`
            : `已发送至「${botRes.botName ?? 'Bot'}」主对话`
        )
        toggleExpanded(false)
        return
      }
      const res = await window.api.orchestrationBoard.dispatchToMiku({
        text: input.text,
        attachments: input.attachments,
        source: 'dropzone',
        emitLaunchEvent: true
      })
      if (res.outcome === 'enqueued_running') {
        toast.success(`已路由至「${res.requirementName}」并启动 #${res.subtaskSeq}`)
      } else if (res.outcome === 'appended_waiting') {
        toast.info(`已加入 #${res.subtaskSeq} 的接力队列`)
      } else if (res.outcome === 'appended_running') {
        toast.success(`已关联 #${res.subtaskSeq}`)
      } else if (res.outcome === 'enqueued_waiting') {
        toast.info(`已路由至「${res.requirementName}」（#${res.subtaskSeq} 排队中）`)
      } else {
        toast.info(
          res.mikuNotified
            ? '未命中明确需求，已转交调度 Bot 研判并暂存待办箱'
            : '未命中明确需求，已暂存待办箱等待分拣'
        )
      }
      toggleExpanded(false)
      return
    }
    const state = await window.api.orchestrationBoard.getState()
    const now = Date.now()
    const title = (input.text.split('\n').find((l) => l.trim()) || '新待办附件').trim().slice(0, 30)
    await window.api.orchestrationBoard.replaceState({
      ...state,
      stagingCards: [
        {
          id: `stg-${now.toString(36)}`,
          title,
          body: input.text,
          attachments: input.attachments,
          source: 'dropzone',
          requirementId: null,
          suggestion: null,
          classifying: true,
          feishuOrigin: null,
          createdAt: now
        },
        ...state.stagingCards
      ]
    })
    toast.success('已存入待办收件箱')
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
          className="flex cursor-ns-resize items-center justify-center rounded-l-md border border-r-0 border-border bg-card px-2 py-0.5 text-muted-foreground shadow-floating ring-1 ring-foreground/15 hover:bg-accent hover:text-foreground"
        >
          <GripHorizontal className="size-3" />
        </div>
        <button
          type="button"
          onClick={() => void window.api.orchestrationBoard.openMainBoard()}
          className="flex flex-col items-center gap-1 rounded-l-lg border border-r-0 border-border bg-card px-2 py-2 text-foreground shadow-floating ring-1 ring-foreground/15 transition-colors hover:bg-accent"
          aria-label="打开 Orca 编排看板"
        >
          <LayoutGrid className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => toggleExpanded(true)}
          className={cn(
            'flex flex-col items-center gap-1 rounded-l-lg border border-r-0 border-border bg-card px-2 py-2.5 text-foreground shadow-floating ring-1 ring-foreground/15 transition-colors hover:bg-accent',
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
        'flex h-screen w-screen flex-col overflow-hidden rounded-xl border border-border bg-card p-3 text-card-foreground shadow-floating ring-1 ring-foreground/15',
        dragOver && 'border-ring ring-1 ring-ring'
      )}
    >
      <DictationController />
      <div
        onPointerDown={startVerticalMove}
        onPointerMove={moveVertical}
        onPointerUp={endVerticalMove}
        onPointerCancel={endVerticalMove}
        className="mb-2 flex cursor-ns-resize items-center justify-between gap-2 text-2xs text-muted-foreground select-none"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium text-foreground">
          <GripHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">快速待办捕获</span>
        </span>
        <div
          className="flex shrink-0 items-center gap-1"
          onPointerDown={(event) => event.stopPropagation()}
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
            title="关闭全局桌面浮窗（切出 Orca 不再自动悬浮，可在待办箱或编排设置重新开启）"
            aria-label="关闭全局桌面浮窗"
            onClick={() => {
              setExpanded(false)
              void window.api.orchestrationBoard.setOutsideCapture(false)
            }}
          >
            <EyeOff className="size-3.5" />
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
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <InboxCaptureBox
          compact
          autoFocus
          captureWindowPaste
          directLabel={directPresentation.label}
          directTooltip={directPresentation.tooltip}
          onSaveToStaging={(payload) => pushCard(payload, false)}
          onDispatchToMiku={(payload) => pushCard(payload, true)}
        />
      </div>
      <Toaster />
    </div>
  )
}
