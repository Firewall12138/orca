const MIN_RAIL_WIDTH = 148
const MAX_RAIL_WIDTH = 280
const MIN_BIG_TASK_COL_WIDTH = 160
const MAX_BIG_TASK_COL_WIDTH = 480
const MIN_STATUS_COL_WIDTH = 104
const MAX_STATUS_COL_WIDTH = 520

export type BoardColumnWidths = {
  bigTask: number
  running: number
  attention: number
  reviewing: number
  done: number
}

export type BoardColumnWidthKey = keyof BoardColumnWidths

export const DEFAULT_COLUMN_WIDTHS: BoardColumnWidths = {
  bigTask: 232,
  running: 204,
  attention: 192,
  reviewing: 232,
  done: 184
}

export type WorkbenchLayoutPrefs = {
  railWidth: number
  railCollapsed: boolean
  dense: boolean
  hideDoneColumn: boolean
  columnWidths: BoardColumnWidths
}

export const DEFAULT_WORKBENCH_LAYOUT: WorkbenchLayoutPrefs = {
  railWidth: 184,
  railCollapsed: false,
  dense: false,
  hideDoneColumn: false,
  columnWidths: DEFAULT_COLUMN_WIDTHS
}

export function clampRailWidth(value: number): number {
  return Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, Math.round(value)))
}

export function clampBoardColumnWidth(key: BoardColumnWidthKey, value: number): number {
  const min = key === 'bigTask' ? MIN_BIG_TASK_COL_WIDTH : MIN_STATUS_COL_WIDTH
  const max = key === 'bigTask' ? MAX_BIG_TASK_COL_WIDTH : MAX_STATUS_COL_WIDTH
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function sanitizeColumnWidths(raw?: Partial<BoardColumnWidths> | null): BoardColumnWidths {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_COLUMN_WIDTHS }
  }
  return {
    bigTask:
      typeof raw.bigTask === 'number'
        ? clampBoardColumnWidth('bigTask', raw.bigTask)
        : DEFAULT_COLUMN_WIDTHS.bigTask,
    running:
      typeof raw.running === 'number'
        ? clampBoardColumnWidth('running', raw.running)
        : DEFAULT_COLUMN_WIDTHS.running,
    attention:
      typeof raw.attention === 'number'
        ? clampBoardColumnWidth('attention', raw.attention)
        : DEFAULT_COLUMN_WIDTHS.attention,
    reviewing:
      typeof raw.reviewing === 'number'
        ? clampBoardColumnWidth('reviewing', raw.reviewing)
        : DEFAULT_COLUMN_WIDTHS.reviewing,
    done:
      typeof raw.done === 'number'
        ? clampBoardColumnWidth('done', raw.done)
        : DEFAULT_COLUMN_WIDTHS.done
  }
}
