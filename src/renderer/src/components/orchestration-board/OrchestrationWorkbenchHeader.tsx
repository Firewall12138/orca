import {
  Archive,
  Clock,
  GitMerge,
  GripHorizontal,
  Inbox,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import type { WorkbenchLayoutPrefs } from './use-workbench-floating-bounds'

type OrchestrationWorkbenchHeaderProps = {
  viewMode: 'focus' | 'requirement'
  onViewModeChange: (mode: 'focus' | 'requirement') => void
  autoAdvanceQueue?: boolean
  onAutoAdvanceQueueChange?: (enabled: boolean) => void
  activeRequirementName: string | null
  mergeSuggestionCount?: number
  externalWaitCount: number
  archiveCount: number
  stagingCount: number
  feishuConnected: boolean
  maximized: boolean
  layout: WorkbenchLayoutPrefs
  onUpdateLayout: (patch: Partial<WorkbenchLayoutPrefs>) => void
  onResetLayout: () => void
  headerDragHandlers: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => void
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => void
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void
  }
  onToggleMaximized: () => void
  onOpenMergeSuggestions?: () => void
  onOpenWaits: () => void
  onOpenArchive: () => void
  onOpenSettings: () => void
  onToggleInbox: () => void
  onClose: () => void
}

export function OrchestrationWorkbenchHeader({
  viewMode,
  onViewModeChange,
  autoAdvanceQueue = true,
  onAutoAdvanceQueueChange,
  activeRequirementName,
  mergeSuggestionCount = 0,
  externalWaitCount,
  archiveCount,
  stagingCount,
  feishuConnected,
  maximized,
  layout,
  onUpdateLayout,
  onResetLayout,
  headerDragHandlers,
  onToggleMaximized,
  onOpenMergeSuggestions,
  onOpenWaits,
  onOpenArchive,
  onOpenSettings,
  onToggleInbox,
  onClose
}: OrchestrationWorkbenchHeaderProps): React.JSX.Element {
  return (
    <header
      {...headerDragHandlers}
      onDoubleClick={(event) => {
        if (
          !(event.target instanceof Element) ||
          !event.target.closest('button, input, [data-no-drag]')
        ) {
          onToggleMaximized()
        }
      }}
      className={cn(
        'flex h-10 shrink-0 items-center gap-2 border-b border-border bg-muted/25 px-3 select-none',
        !maximized && 'cursor-grab active:cursor-grabbing'
      )}
    >
      {!maximized ? (
        <GripHorizontal className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
      ) : null}

      {viewMode === 'requirement' ? (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={layout.railCollapsed ? '展开左侧需求栏' : '折叠左侧需求栏'}
          onClick={() => onUpdateLayout({ railCollapsed: !layout.railCollapsed })}
        >
          {layout.railCollapsed ? (
            <PanelLeftOpen className="size-3.5" />
          ) : (
            <PanelLeftClose className="size-3.5" />
          )}
        </Button>
      ) : null}

      <div
        data-no-drag
        className="inline-flex items-center rounded-md border border-border bg-background p-0.5"
      >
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

      <div data-no-drag className="ml-auto flex items-center gap-1">
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost-muted" size="xs">
              <SlidersHorizontal className="size-3.5" />
              视图
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-60">
            <div className="flex flex-col gap-2.5 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-foreground">紧凑卡片密度</span>
                <Switch
                  checked={layout.dense}
                  onCheckedChange={(dense) => onUpdateLayout({ dense })}
                  aria-label="紧凑卡片密度"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-foreground">隐藏「已完成」列</span>
                <Switch
                  checked={layout.hideDoneColumn}
                  onCheckedChange={(hideDoneColumn) => onUpdateLayout({ hideDoneColumn })}
                  aria-label="隐藏已完成列"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-foreground">折叠左侧需求栏</span>
                <Switch
                  checked={layout.railCollapsed}
                  onCheckedChange={(railCollapsed) => onUpdateLayout({ railCollapsed })}
                  aria-label="折叠左侧需求栏"
                />
              </div>
              {onAutoAdvanceQueueChange ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground">会话完成自动接棒</span>
                  <Switch
                    checked={autoAdvanceQueue}
                    onCheckedChange={onAutoAdvanceQueueChange}
                    aria-label="会话完成自动接棒"
                  />
                </div>
              ) : null}
              <div className="border-t border-border pt-2">
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  className="w-full justify-start"
                  onClick={onResetLayout}
                >
                  <RotateCcw className="size-3" />
                  重置浮窗位置与布局
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        {onOpenMergeSuggestions ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            className="relative"
            onClick={onOpenMergeSuggestions}
          >
            <GitMerge className="size-3.5" />
            合并助手
            {mergeSuggestionCount > 0 ? (
              <>
                <span className="font-mono text-3xs tabular-nums">({mergeSuggestionCount})</span>
                <span className="size-1.5 rounded-full bg-agent-working" />
              </>
            ) : null}
          </Button>
        ) : null}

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
