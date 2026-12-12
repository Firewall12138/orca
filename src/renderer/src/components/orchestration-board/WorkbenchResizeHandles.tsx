import { useRef } from 'react'
import type { FloatingTerminalPanelBounds } from '../floating-terminal/geometry/floating-terminal-panel-bounds'

const RESIZE_HANDLES = [
  ['n', 'top-0 left-2 right-2 h-2 cursor-n-resize'],
  ['s', 'bottom-0 left-2 right-2 h-2 cursor-s-resize'],
  ['w', 'left-0 top-2 bottom-2 w-2 cursor-w-resize'],
  ['e', 'right-0 top-2 bottom-2 w-2 cursor-e-resize'],
  ['nw', 'left-0 top-0 size-3 cursor-nw-resize'],
  ['ne', 'right-0 top-0 size-3 cursor-ne-resize'],
  ['sw', 'left-0 bottom-0 size-3 cursor-sw-resize'],
  ['se', 'right-0 bottom-0 size-3 cursor-se-resize']
] as const

type ResizeEdge = (typeof RESIZE_HANDLES)[number][0]

type WorkbenchResizeHandlesProps = {
  bounds: FloatingTerminalPanelBounds
  minWidth?: number
  minHeight?: number
  onPreviewBounds: (bounds: FloatingTerminalPanelBounds) => void
  onCommitBounds: () => void
}

/** 8-edge resize handles matched to OrchestrationWorkbench's exact minimum size so left/top drags never slide. */
export function WorkbenchResizeHandles({
  bounds,
  minWidth = 640,
  minHeight = 380,
  onPreviewBounds,
  onCommitBounds
}: WorkbenchResizeHandlesProps): React.JSX.Element {
  const resizeRef = useRef<{
    pointerId: number
    edge: ResizeEdge
    startX: number
    startY: number
    bounds: FloatingTerminalPanelBounds
    moved: boolean
  } | null>(null)

  const handleStart =
    (edge: ResizeEdge) =>
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      resizeRef.current = {
        pointerId: event.pointerId,
        edge,
        startX: event.clientX,
        startY: event.clientY,
        bounds,
        moved: false
      }
      event.currentTarget.setPointerCapture(event.pointerId)
    }

  const handleMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - resize.startX
    const dy = event.clientY - resize.startY
    if (dx === 0 && dy === 0) {
      return
    }
    const next = { ...resize.bounds }
    if (resize.edge.includes('e')) {
      next.width = Math.max(minWidth, resize.bounds.width + dx)
    }
    if (resize.edge.includes('s')) {
      next.height = Math.max(minHeight, resize.bounds.height + dy)
    }
    if (resize.edge.includes('w')) {
      const clampedW = Math.max(minWidth, resize.bounds.width - dx)
      next.left = resize.bounds.left + (resize.bounds.width - clampedW)
      next.width = clampedW
    }
    if (resize.edge.includes('n')) {
      const clampedH = Math.max(minHeight, resize.bounds.height - dy)
      next.top = resize.bounds.top + (resize.bounds.height - clampedH)
      next.height = clampedH
    }
    resize.moved = true
    onPreviewBounds(next)
  }

  const handleEnd = (event: React.PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current
    if (!resize || resize.pointerId !== event.pointerId) {
      return
    }
    if (resize.moved) {
      onCommitBounds()
    }
    resizeRef.current = null
  }

  return (
    <>
      {RESIZE_HANDLES.map(([edge, className]) => (
        <div
          key={edge}
          className={`absolute z-10 ${className}`}
          data-no-drag
          onPointerDown={handleStart(edge)}
          onPointerMove={handleMove}
          onPointerUp={handleEnd}
          onPointerCancel={handleEnd}
        />
      ))}
    </>
  )
}
