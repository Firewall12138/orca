import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { cn } from '@/lib/class-names'

type ScrollMetrics = {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}

type BoardHorizontalScrollbarProps = {
  scrollRef: RefObject<HTMLDivElement | null>
  layoutVersion: string
}

/** Pinned bottom horizontal slider so wide/resized board columns slide smoothly at any vertical offset. */
export function BoardHorizontalScrollbar({
  scrollRef,
  layoutVersion
}: BoardHorizontalScrollbarProps): React.JSX.Element | null {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [metrics, setMetrics] = useState<ScrollMetrics>({
    scrollLeft: 0,
    scrollWidth: 0,
    clientWidth: 0
  })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startScrollLeft: number
    maxScroll: number
    maxThumbOffset: number
  } | null>(null)

  const syncMetrics = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    const next: ScrollMetrics = {
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth
    }
    setMetrics((prev) =>
      prev.scrollLeft === next.scrollLeft &&
      prev.scrollWidth === next.scrollWidth &&
      prev.clientWidth === next.clientWidth
        ? prev
        : next
    )
  }, [scrollRef])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    syncMetrics()
    const onScroll = () => syncMetrics()
    el.addEventListener('scroll', onScroll, { passive: true })
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncMetrics()) : null
    observer?.observe(el)
    if (el.firstElementChild) {
      observer?.observe(el.firstElementChild)
    }
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer?.disconnect()
    }
  }, [scrollRef, syncMetrics, layoutVersion])

  const maxScroll = Math.max(0, metrics.scrollWidth - metrics.clientWidth)
  if (maxScroll <= 2 || metrics.clientWidth <= 0) {
    return null
  }

  const ratio = Math.min(1, metrics.clientWidth / Math.max(metrics.scrollWidth, 1))
  const thumbPct = Math.max(12, Math.round(ratio * 1000) / 10)
  const progress = maxScroll > 0 ? Math.min(1, Math.max(0, metrics.scrollLeft / maxScroll)) : 0
  const leftPct = progress * (100 - thumbPct)

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) {
      return
    }
    const track = trackRef.current
    const scroller = scrollRef.current
    if (!track || !scroller) {
      return
    }
    const rect = track.getBoundingClientRect()
    const thumbPx = (rect.width * thumbPct) / 100
    const maxOffset = Math.max(1, rect.width - thumbPx)
    const targetOffset = Math.min(maxOffset, Math.max(0, event.clientX - rect.left - thumbPx / 2))
    scroller.scrollLeft = (targetOffset / maxOffset) * maxScroll
  }

  const handleThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    const track = trackRef.current
    const scroller = scrollRef.current
    if (!track || !scroller) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const trackWidth = track.getBoundingClientRect().width
    const thumbPx = (trackWidth * thumbPct) / 100
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: scroller.scrollLeft,
      maxScroll,
      maxThumbOffset: Math.max(1, trackWidth - thumbPx)
    }
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleThumbPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const scroller = scrollRef.current
    if (!drag || !scroller || drag.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - drag.startX
    const nextScroll = drag.startScrollLeft + (dx / drag.maxThumbOffset) * drag.maxScroll
    scroller.scrollLeft = Math.min(drag.maxScroll, Math.max(0, nextScroll))
  }

  const handleThumbPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null
      setDragging(false)
    }
  }

  return (
    <div
      data-board-horizontal-scrollbar
      className="flex shrink-0 items-center gap-2 border-t border-border/70 bg-card/85 px-3 py-1.5"
    >
      <div
        ref={trackRef}
        role="scrollbar"
        aria-orientation="horizontal"
        aria-label="左右滑动看板列"
        aria-valuenow={Math.round(progress * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
        onPointerDown={handleTrackPointerDown}
        className="relative h-2.5 flex-1 cursor-pointer rounded-full bg-muted/80"
      >
        <div
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={handleThumbPointerUp}
          onPointerCancel={handleThumbPointerUp}
          style={{ width: `${thumbPct}%`, left: `${leftPct}%` }}
          className={cn(
            'absolute inset-y-0 rounded-full transition-colors',
            dragging
              ? 'cursor-grabbing bg-foreground/55'
              : 'cursor-grab bg-muted-foreground/45 hover:bg-muted-foreground/65'
          )}
        />
      </div>
    </div>
  )
}
