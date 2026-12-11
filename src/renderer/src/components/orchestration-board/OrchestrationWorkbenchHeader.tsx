import { Archive, Clock, Inbox, Maximize2, Minimize2, Settings2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

type OrchestrationWorkbenchHeaderProps = {
  viewMode: 'focus' | 'requirement'
  onViewModeChange: (mode: 'focus' | 'requirement') => void
  activeRequirementName: string | null
  externalWaitCount: number
  archiveCount: number
  stagingCount: number
  feishuConnected: boolean
  maximized: boolean
  onToggleMaximized: () => void
  onOpenWaits: () => void
  onOpenArchive: () => void
  onOpenSettings: () => void
  onToggleInbox: () => void
  onClose: () => void
}

export function OrchestrationWorkbenchHeader({
  viewMode,
  onViewModeChange,
  activeRequirementName,
  externalWaitCount,
  archiveCount,
  stagingCount,
  feishuConnected,
  maximized,
  onToggleMaximized,
  onOpenWaits,
  onOpenArchive,
  onOpenSettings,
  onToggleInbox,
  onClose
}: OrchestrationWorkbenchHeaderProps): React.JSX.Element {
  return (
    <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-muted/25 px-3 select-none">
      <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
        {(
          [
            ['requirement', '按需求'],
            ['focus', '今日焦点']
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => onViewModeChange(mode)}
            className={cn(
              'rounded-sm px-2 py-0.5 text-2xs font-medium transition-colors',
              viewMode === mode
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {viewMode === 'requirement' && activeRequirementName ? (
        <span className="truncate text-xs font-medium text-foreground">
          {activeRequirementName}
        </span>
      ) : null}

      <div className="ml-auto flex items-center gap-1">
        <Button type="button" variant="ghost-muted" size="xs" onClick={onOpenWaits}>
          <Clock className="size-3.5" />
          等外部
          {externalWaitCount > 0 ? (
            <span className="font-mono text-3xs tabular-nums">({externalWaitCount})</span>
          ) : null}
        </Button>

        <Button type="button" variant="ghost-muted" size="xs" onClick={onOpenArchive}>
          <Archive className="size-3.5" />
          回收站
          {archiveCount > 0 ? (
            <span className="font-mono text-3xs tabular-nums">({archiveCount})</span>
          ) : null}
        </Button>

        <Button type="button" variant="ghost-muted" size="xs" onClick={onToggleInbox}>
          <Inbox className="size-3.5" />
          待办箱
          {stagingCount > 0 ? (
            <span className="font-mono text-3xs tabular-nums">({stagingCount})</span>
          ) : null}
        </Button>

        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          className="relative"
          onClick={onOpenSettings}
        >
          <Settings2 className="size-3.5" />
          飞书与配置
          {feishuConnected ? <span className="size-1.5 rounded-full bg-agent-working" /> : null}
        </Button>

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={maximized ? '还原窗口大小' : '最大化看板'}
          onClick={onToggleMaximized}
        >
          {maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label="收起多需求编排看板"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </header>
  )
}
