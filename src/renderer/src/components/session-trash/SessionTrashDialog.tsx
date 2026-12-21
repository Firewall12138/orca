import { FileCode, Globe, MessageSquare, RotateCcw, Search, Terminal, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type {
  SessionTrashItem,
  SessionTrashItemKind
} from '../../../../shared/session-trash/session-trash-types'

type FilterMode = 'all' | 'current' | 'chat' | 'cards'

function formatTimeAgo(ts: number): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000))
  if (diffMin < 1) {
    return '刚刚'
  }
  if (diffMin < 60) {
    return `${diffMin} 分钟前`
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return `${diffHours} 小时前`
  }
  return `${Math.floor(diffHours / 24)} 天前`
}

function KindIcon({ kind }: { kind: SessionTrashItemKind }): React.JSX.Element {
  switch (kind) {
    case 'browser':
      return <Globe className="size-3.5 shrink-0 text-muted-foreground" />
    case 'editor':
      return <FileCode className="size-3.5 shrink-0 text-muted-foreground" />
    case 'terminal':
      return <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
    case 'agent-session':
    default:
      return <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
  }
}

type SessionTrashDialogProps = {
  open: boolean
  loading: boolean
  items: readonly SessionTrashItem[]
  activeWorktreeId: string | null
  onClose: () => void
  onRefresh: () => Promise<void>
  onRestore: (item: SessionTrashItem) => Promise<void>
  onPurge: (item: SessionTrashItem) => Promise<void>
  onClearAll: () => Promise<void>
}

export function SessionTrashDialog({
  open,
  loading,
  items,
  activeWorktreeId,
  onClose,
  onRefresh,
  onRestore,
  onPurge,
  onClearAll
}: SessionTrashDialogProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterMode>('all')
  const [busyId, setBusyId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (filter === 'current' && activeWorktreeId && item.workspaceId !== activeWorktreeId) {
        return false
      }
      if (filter === 'chat' && item.kind !== 'agent-session') {
        return false
      }
      if (filter === 'cards' && item.kind === 'agent-session') {
        return false
      }
      if (!q) {
        return true
      }
      return (
        item.title.toLowerCase().includes(q) ||
        item.workspaceLabel.toLowerCase().includes(q) ||
        (item.preview ?? '').toLowerCase().includes(q) ||
        (item.agent ?? '').toLowerCase().includes(q)
      )
    })
  }, [items, query, filter, activeWorktreeId])

  const handleRestore = async (item: SessionTrashItem) => {
    setBusyId(item.id)
    try {
      await onRestore(item)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>回收站 · 对话与卡片找回</DialogTitle>
          <DialogDescription>
            独立于编排看板：自动收纳各工作区已关闭/误删的原生 AI
            对话（保留完整历史）与网页/文件/终端卡片，点击即可还原回原工作区。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[200px] flex-1 items-center gap-1.5">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              value={query}
              placeholder="按工作区（如 firefly mew）、标题、Agent 或内容搜索..."
              density="compact"
              className="min-w-0 flex-1"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="inline-flex items-center rounded-md border border-border bg-muted/30 p-0.5">
            {(
              [
                ['all', '全部'],
                ['current', '当前工作区'],
                ['chat', 'AI 对话'],
                ['cards', '卡片']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={cn(
                  'rounded-sm px-2 py-0.5 text-2xs font-medium transition-colors',
                  filter === key
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <Button type="button" variant="ghost-muted" size="xs" onClick={() => void onRefresh()}>
            刷新
          </Button>
          {items.length > 0 ? (
            <Button type="button" variant="ghost-muted" size="xs" onClick={() => void onClearAll()}>
              清空列表
            </Button>
          ) : null}
        </div>

        <div className="scrollbar-sleek flex max-h-[56vh] flex-col gap-2 overflow-y-auto pr-1">
          {loading && items.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">正在扫描可恢复记录...</p>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">
              当前筛选条件下暂无已删除的对话或卡片。
            </p>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/30"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <KindIcon kind={item.kind} />
                    <Badge variant="compactOutline">{item.workspaceLabel}</Badge>
                    {item.agent ? (
                      <Badge variant="compactMuted">{item.agent.toUpperCase()}</Badge>
                    ) : (
                      <Badge variant="compactMuted">{item.kind}</Badge>
                    )}
                    <span className="ml-auto font-mono text-3xs text-muted-foreground">
                      {formatTimeAgo(item.closedAt)}
                    </span>
                  </div>
                  <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                  {item.preview ? (
                    <p className="line-clamp-2 text-2xs leading-4 text-muted-foreground">
                      {item.preview}
                    </p>
                  ) : item.url || item.filePath ? (
                    <p className="truncate font-mono text-3xs text-muted-foreground">
                      {item.url || item.filePath}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={busyId === item.id}
                    onClick={() => void handleRestore(item)}
                  >
                    <RotateCcw className="size-3" />
                    恢复
                  </Button>
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label="从回收站移出"
                    onClick={() => void onPurge(item)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
