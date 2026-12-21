import type {
  SubtaskStatus,
  ExternalWaitDeliveryStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
export const REMOVE_STATUS_CHOICES: { value: SubtaskStatus | 'keep'; label: string }[] = [
  { value: 'keep', label: '保持原状' },
  { value: 'waiting', label: '等待中' },
  { value: 'running', label: '进行中' },
  { value: 'awaiting_reply', label: '需我介入' },
  { value: 'reviewing', label: '待验收' },
  { value: 'done', label: '已完成' }
]

export const SUBTASK_STATUS_TEXT: Record<SubtaskStatus, string> = {
  waiting: '等待中',
  running: '进行中',
  awaiting_reply: '需我介入',
  blocked: '需我介入',
  reviewing: '待验收',
  done: '已完成'
}

export const DELIVERY_STATUS_TEXT: Record<ExternalWaitDeliveryStatus, string> = {
  pending: '待终态接棒',
  sent: '已唤醒会话',
  queued: '已自动排队',
  skipped_attention: '会话待人工确认',
  session_closed: '原会话已关闭',
  no_session: '未绑定会话',
  failed: '投递失败'
}

export const formatCheckedTime = (ts: number | null): string =>
  ts
    ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '待首次探测'
