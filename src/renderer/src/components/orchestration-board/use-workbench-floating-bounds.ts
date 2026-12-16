import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FloatingTerminalPanelBounds } from '../floating-terminal/geometry/floating-terminal-panel-bounds'
import {
  clampBoardColumnWidth,
  clampRailWidth,
  DEFAULT_COLUMN_WIDTHS,
  DEFAULT_WORKBENCH_LAYOUT,
  sanitizeColumnWidths,
  type BoardColumnWidthKey,
  type BoardColumnWidths,
  type WorkbenchLayoutPrefs
} from './workbench-layout-prefs'

export type { BoardColumnWidthKey, BoardColumnWidths, WorkbenchLayoutPrefs }

export function useBoardScrollPosition(visible: boolean, requirementId?: string) {
  const boardScrollRef = useRef<HTMLDivElement | null>(null)
  const scrollPositions = useRef(new Map<string, { left: number; top: number }>())
  useLayoutEffect(() => {
    const element = boardScrollRef.current
    const positions = scrollPositions.current
    if (!visible || !element || !requirementId) {
      return
    }
    const position = positions.get(requirementId)
    element.scrollTop = position?.top ?? 0
    element.scrollLeft = position?.left ?? 0
    return () => {
      positions.set(requirementId, { top: element.scrollTop, left: element.scrollLeft })
    }
  }, [visible, requirementId])
  return boardScrollRef
}

const BOUNDS_STORAGE_KEY = 'orca-orchestration-workbench-bounds-v1'
const LAYOUT_STORAGE_KEY = 'orca-orchestration-workbench-layout-v1'
const MIN_WIDTH = 640
const MIN_HEIGHT = 380
const EDGE_MARGIN = 12
const TOP_SAFE_MARGIN = 36

function viewportSize(): { width: number; height: number } {
  return {
    width: typeof window === 'undefined' ? 1400 : window.innerWidth,
    height: typeof window === 'undefined' ? 860 : window.innerHeight
  }
}

function defaultBounds(): FloatingTerminalPanelBounds {
  const vp = viewportSize()
  const width = Math.max(MIN_WIDTH, Math.min(Math.round(vp.width * 0.86), 1260))
  const height = Math.max(MIN_HEIGHT, Math.min(Math.round(vp.height * 0.8), 760))
  return {
    left: Math.max(EDGE_MARGIN, Math.round((vp.width - width) / 2)),
    top: Math.max(TOP_SAFE_MARGIN, Math.round((vp.height - height) / 2)),
    width,
    height
  }
}

function clampBounds(raw: FloatingTerminalPanelBounds): FloatingTerminalPanelBounds {
  const vp = viewportSize()
  const maxW = Math.max(MIN_WIDTH, vp.width - EDGE_MARGIN * 2)
  const maxH = Math.max(MIN_HEIGHT, vp.height - TOP_SAFE_MARGIN - EDGE_MARGIN)
  const width = Math.min(Math.max(MIN_WIDTH, Math.round(raw.width)), maxW)
  const height = Math.min(Math.max(MIN_HEIGHT, Math.round(raw.height)), maxH)
  const left = Math.min(
    Math.max(EDGE_MARGIN, Math.round(raw.left)),
    Math.max(EDGE_MARGIN, vp.width - width - EDGE_MARGIN)
  )
  const top = Math.min(
    Math.max(TOP_SAFE_MARGIN, Math.round(raw.top)),
    Math.max(TOP_SAFE_MARGIN, vp.height - height - EDGE_MARGIN)
  )
  return { left, top, width, height }
}

function readPersistedBounds(): FloatingTerminalPanelBounds {
  if (typeof window === 'undefined') {
    return defaultBounds()
  }
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(BOUNDS_STORAGE_KEY) || 'null'
    ) as Partial<FloatingTerminalPanelBounds> | null
    if (
      parsed &&
      typeof parsed.left === 'number' &&
      typeof parsed.top === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number'
    ) {
      return clampBounds(parsed as FloatingTerminalPanelBounds)
    }
  } catch {
    // Ignore malformed persisted geometry.
  }
  return defaultBounds()
}

function readPersistedLayout(): WorkbenchLayoutPrefs {
  if (typeof window === 'undefined') {
    return DEFAULT_WORKBENCH_LAYOUT
  }
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(LAYOUT_STORAGE_KEY) || 'null'
    ) as Partial<WorkbenchLayoutPrefs> | null
    if (parsed) {
      return {
        railWidth:
          typeof parsed.railWidth === 'number'
            ? clampRailWidth(parsed.railWidth)
            : DEFAULT_WORKBENCH_LAYOUT.railWidth,
        railCollapsed: Boolean(parsed.railCollapsed),
        dense: Boolean(parsed.dense),
        hideDoneColumn: Boolean(parsed.hideDoneColumn),
        columnWidths: sanitizeColumnWidths(parsed.columnWidths)
      }
    }
  } catch {
    // Ignore malformed persisted layout.
  }
  return DEFAULT_WORKBENCH_LAYOUT
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, input, textarea, select, a, [role="button"], [data-no-drag]'))
  )
}

export function useWorkbenchFloatingBounds(maximized: boolean) {
  const [bounds, setBounds] = useState<FloatingTerminalPanelBounds>(() => readPersistedBounds())
  const [layout, setLayout] = useState<WorkbenchLayoutPrefs>(() => readPersistedLayout())
  const latestBoundsRef = useRef(bounds)
  const latestLayoutRef = useRef(layout)

  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originLeft: number
    originTop: number
    moved: boolean
  } | null>(null)

  const persistBounds = useCallback((next: FloatingTerminalPanelBounds) => {
    try {
      window.localStorage.setItem(BOUNDS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Storage unavailable.
    }
  }, [])

  const previewBounds = useCallback((next: FloatingTerminalPanelBounds) => {
    const clamped = clampBounds(next)
    latestBoundsRef.current = clamped
    setBounds(clamped)
  }, [])

  const commitBounds = useCallback(() => {
    persistBounds(latestBoundsRef.current)
  }, [persistBounds])

  const updateLayout = useCallback((patch: Partial<WorkbenchLayoutPrefs>) => {
    const prev = latestLayoutRef.current
    const next: WorkbenchLayoutPrefs = {
      ...prev,
      ...patch,
      railWidth: patch.railWidth !== undefined ? clampRailWidth(patch.railWidth) : prev.railWidth,
      columnWidths: patch.columnWidths
        ? sanitizeColumnWidths({ ...prev.columnWidths, ...patch.columnWidths })
        : prev.columnWidths
    }
    latestLayoutRef.current = next
    setLayout(next)
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage write errors.
    }
  }, [])

  const resetBounds = useCallback(() => {
    const next = defaultBounds()
    latestBoundsRef.current = next
    setBounds(next)
    persistBounds(next)
    updateLayout({ ...DEFAULT_WORKBENCH_LAYOUT, columnWidths: { ...DEFAULT_COLUMN_WIDTHS } })
  }, [persistBounds, updateLayout])

  const updateColumnWidth = useCallback(
    (key: BoardColumnWidthKey, width: number) => {
      const clamped = clampBoardColumnWidth(key, width)
      if (latestLayoutRef.current.columnWidths[key] === clamped) {
        return
      }
      updateLayout({
        columnWidths: {
          ...latestLayoutRef.current.columnWidths,
          [key]: clamped
        }
      })
    },
    [updateLayout]
  )

  const resetColumnWidth = useCallback(
    (key: BoardColumnWidthKey) => {
      updateColumnWidth(key, DEFAULT_COLUMN_WIDTHS[key])
    },
    [updateColumnWidth]
  )

  useEffect(() => {
    const onResize = () => {
      const clamped = clampBounds(latestBoundsRef.current)
      latestBoundsRef.current = clamped
      setBounds(clamped)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (maximized || event.button !== 0 || isInteractiveTarget(event.target)) {
        return
      }
      event.preventDefault()
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: latestBoundsRef.current.left,
        originTop: latestBoundsRef.current.top,
        moved: false
      }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [maximized]
  )

  const onHeaderPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) {
        return
      }
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.moved && Math.hypot(dx, dy) < 3) {
        return
      }
      drag.moved = true
      previewBounds({
        ...latestBoundsRef.current,
        left: drag.originLeft + dx,
        top: drag.originTop + dy
      })
    },
    [previewBounds]
  )

  const onHeaderPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) {
        return
      }
      if (drag.moved) {
        commitBounds()
      }
      dragRef.current = null
    },
    [commitBounds]
  )

  return {
    bounds,
    previewBounds,
    commitBounds,
    resetBounds,
    layout,
    updateLayout,
    updateColumnWidth,
    resetColumnWidth,
    headerDragHandlers: {
      onPointerDown: onHeaderPointerDown,
      onPointerMove: onHeaderPointerMove,
      onPointerUp: onHeaderPointerUp,
      onPointerCancel: onHeaderPointerUp
    }
  }
}
