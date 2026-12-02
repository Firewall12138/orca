import {
  Activity,
  Copy,
  ExternalLink,
  Globe,
  Hand,
  OctagonX,
  RefreshCw,
  Settings,
  Unlink
} from 'lucide-react'
import { toast } from 'sonner'
import type { ChromeBridgeStatus } from '../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

type ChromeBridgePopoverBodyProps = {
  status: ChromeBridgeStatus | null
  loading: boolean
  busy: boolean
  onRefresh: () => void
  onControlTab: (action: 'focus' | 'claim' | 'detach' | 'stop_all', tabId?: number) => void
  onOpenSettings: () => void
}

export function ChromeBridgePopoverBody({
  status,
  loading,
  busy,
  onRefresh,
  onControlTab,
  onOpenSettings
}: ChromeBridgePopoverBodyProps): React.JSX.Element {
  const t = useTranslate()
  const connected = status?.connected === true
  const tabs = (status?.tabs ?? [])
    .filter((tab) => !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://'))
    .slice(0, 6)
  const timeline = (status?.timeline ?? []).slice(0, 10)
  const engineLabel =
    status?.activeEngine === 'rust'
      ? 'Rust'
      : status?.activeEngine === 'node-fallback'
        ? 'Node'
        : 'Offline'

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">
            {t('chromeBridge.popover.title', 'Chrome Bridge')}
          </span>
          <Badge variant={connected ? 'default' : 'outline'}>
            {connected ? engineLabel : t('chromeBridge.popover.offline', 'Offline')}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={loading}
            onClick={onRefresh}
            aria-label={t('chromeBridge.popover.refresh', 'Refresh')}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onOpenSettings}
            aria-label={t('chromeBridge.popover.settings', 'Settings')}
          >
            <Settings className="size-3.5" />
          </Button>
        </div>
      </div>

      {!connected ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">
            {t(
              'chromeBridge.popover.notConnectedHelp',
              'Chrome extension is not connected. Open Chrome Bridge settings to install or reload the extension.'
            )}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onOpenSettings}>
            {t('chromeBridge.popover.openSettings', 'Open Chrome Bridge settings')}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('chromeBridge.popover.tabsHeader', 'Chrome Tabs ({{count}})', {
                count: tabs.length
              })}
            </span>
            <Button
              type="button"
              variant="destructive"
              size="xs"
              disabled={busy}
              onClick={() => onControlTab('stop_all')}
            >
              <OctagonX className="size-3" />
              {t('chromeBridge.popover.stopAll', 'Stop all')}
            </Button>
          </div>

          {tabs.length > 0 ? (
            <div className="divide-y divide-border rounded-lg border border-border bg-background/70">
              {tabs.map((tab) => (
                <div key={tab.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium">
                        {tab.title ||
                          tab.url ||
                          t('chromeBridge.tabNumber', 'Tab #{{id}}', { id: tab.id })}
                      </span>
                      {tab.attached ? (
                        <Badge variant="default">{t('chromeBridge.cdp', 'CDP')}</Badge>
                      ) : null}
                    </div>
                    <p className="truncate font-mono text-3xs text-muted-foreground">{tab.url}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      onClick={() => {
                        const title = (
                          tab.title ||
                          tab.url ||
                          t('chromeBridge.tabNumber', 'Tab #{{id}}', { id: tab.id })
                        )
                          .replace(/\s+/g, ' ')
                          .trim()
                        void navigator.clipboard
                          .writeText(`[Chrome Tab #${tab.id} · "${title}" (${tab.url})]`)
                          .then(() =>
                            toast.message(
                              t('chromeBridge.popover.tabRefCopied', 'Copied Chrome tab reference')
                            )
                          )
                          .catch(() => {})
                      }}
                      aria-label={t('chromeBridge.popover.copyTabRef', 'Copy tab reference')}
                    >
                      <Copy className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      onClick={() => onControlTab('claim', tab.id)}
                      aria-label={t('chromeBridge.popover.claimTab', 'Claim tab')}
                    >
                      <Hand className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={busy}
                      onClick={() => onControlTab('focus', tab.id)}
                      aria-label={t('chromeBridge.popover.focusTab', 'Focus tab')}
                    >
                      <ExternalLink className="size-3" />
                    </Button>
                    {tab.attached ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={busy}
                        onClick={() => onControlTab('detach', tab.id)}
                        aria-label={t('chromeBridge.popover.detachTab', 'Detach debugger')}
                      >
                        <Unlink className="size-3" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Activity className="size-3" />
              {t('chromeBridge.popover.timelineHeader', 'Live Action Timeline')}
            </div>
            {timeline.length === 0 ? (
              <p className="rounded-lg border border-border bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">
                {t('chromeBridge.popover.timelineEmpty', 'No browser actions recorded yet.')}
              </p>
            ) : (
              <div className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background/70 scrollbar-sleek">
                {timeline.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'truncate font-mono text-2xs',
                            !item.ok && 'text-destructive'
                          )}
                        >
                          {item.summary}
                        </span>
                        {item.lane ? <Badge variant="outline">{item.lane}</Badge> : null}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                      {t('chromeBridge.durationMs', '{{duration}} ms', {
                        duration: item.durationMs
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
