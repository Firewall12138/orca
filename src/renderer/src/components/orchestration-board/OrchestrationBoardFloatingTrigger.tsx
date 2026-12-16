import { LayoutGrid } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { cn } from '@/lib/class-names'
import { isMacPlatform } from './orchestration-board-events'

const STORAGE_KEY = 'orca-orchestration-board-trigger-pos-v1'
const BUTTON_SIZE = 36
const MARGIN = 8
const SAFE_TOP = 36
const DEFAULT_RIGHT_GAP = 24
const DEFAULT_BOTTOM_GAP = 118

type TriggerPos = { left: number; top: number }

function viewport(): { width: number; height: number } {
  return {
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 800 : window.innerHeight
  }
}

function clampPos(pos: TriggerPos): TriggerPos {
  const vp = viewport()
  return {
    left: Math.min(
      Math.max(MARGIN, Math.round(pos.left)),
      Math.max(MARGIN, vp.width - BUTTON_SIZE - MARGIN)
    ),
    top: Math.min(
      Math.max(SAFE_TOP, Math.round(pos.top)),
      Math.max(SAFE_TOP, vp.height - BUTTON_SIZE - MARGIN)
    )
  }
}

function defaultPos(): TriggerPos {
  const vp = viewport()
  return clampPos({
    left: vp.width - BUTTON_SIZE - DEFAULT_RIGHT_GAP,
    top: vp.height - BUTTON_SIZE - DEFAULT_BOTTOM_GAP
  })
}

function readPersistedPos(): TriggerPos {
  if (typeof window === 'undefined') {
    return defaultPos()
  }
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) || 'null'
    ) as Partial<TriggerPos> | null
    if (parsed && typeof parsed.left === 'number' && typeof parsed.top === 'number') {
      return clampPos({ left: parsed.left, top: parsed.top })
    }
  } catch {
    // Ignore malformed saved trigger coordinates.
  }
  return defaultPos()
}

type OrchestrationBoardFloatingTriggerProps = {
  open: boolean
  attentionCount: number
  onToggle: () => void
}

/** Draggable bottom-right floating launcher matching Orca's native FloatingTerminalToggleButton. */
export function OrchestrationBoardFloatingTrigger({
  open,
  attentionCount,
  onToggle
}: OrchestrationBoardFloatingTriggerProps): React.JSX.Element {
  const [pos, setPos] = useState<TriggerPos>(() => readPersistedPos())
  const posRef = useRef(pos)
  posRef.current = pos
  const suppressClickRef = useRef(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originLeft: number
    originTop: number
    moved: boolean
  } | null>(null)

  const shortcutText =
    useOptionalShortcutLabel('orchestrationBoard.toggle') ??
    (isMacPlatform() ? '⌘⇧K' : 'Ctrl+Shift+K')

  useEffect(() => {
    const onResize = () => setPos((prev) => clampPos(prev))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const savePos = useCallback((next: TriggerPos) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Storage unavailable.
    }
  }, [])

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: posRef.current.left,
      originTop: posRef.current.top,
      moved: false
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < 4) {
      return
    }
    drag.moved = true
    const next = clampPos({ left: drag.originLeft + dx, top: drag.originTop + dy })
    posRef.current = next
    setPos(next)
  }

  const handlePointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    suppressClickRef.current = drag.moved
    if (drag.moved) {
      savePos(posRef.current)
    }
    dragRef.current = null
  }

  const showAttentionDot = !open && attentionCount > 0

  return (
    <div
      className="fixed z-[46]"
      style={{ left: pos.left, top: pos.top, WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-orchestration-floating-trigger
            aria-label={open ? '收起多需求编排看板' : '显示多需求编排看板'}
            aria-pressed={open}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onClick={(event) => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false
                event.preventDefault()
                event.stopPropagation()
                return
              }
              onToggle()
            }}
            className={cn(
              'relative inline-flex size-9 cursor-grab items-center justify-center rounded-lg border border-floating-border bg-card text-foreground shadow-floating transition-transform hover:-translate-y-0.5 hover:bg-accent active:translate-y-0 active:cursor-grabbing dark:bg-accent',
              open && 'border-ring bg-accent'
            )}
          >
            <LayoutGrid className="size-4" />
            {showAttentionDot ? (
              <span
                aria-hidden
                className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-agent-question ring-2 ring-card dark:ring-accent"
              />
            ) : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side="left" sideOffset={6}>
          {open ? `收起多需求编排看板 (${shortcutText})` : `显示多需求编排看板 (${shortcutText})`}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
