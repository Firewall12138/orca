import { ExternalLink, Globe, Hand, OctagonX, Unlink } from 'lucide-react'
import type {
  ChromeBridgeManagedSession,
  ChromeBridgeTabInfo
} from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { useTranslate } from '@/i18n/use-translate'

type ChromeBridgeTabsPanelProps = {
  connected: boolean
  tabs: ChromeBridgeTabInfo[]
  sessions: ChromeBridgeManagedSession[]
  busyAction: string | null
  onControlTab: (action: 'focus' | 'claim' | 'detach' | 'stop_all', tabId?: number) => void
}

export function ChromeBridgeTabsPanel({
  connected,
  tabs,
  sessions,
  busyAction,
  onControlTab
}: ChromeBridgeTabsPanelProps): React.JSX.Element {
  const t = useTranslate()
  const visibleTabs = tabs
    .filter((tab) => !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://'))
    .slice(0, 12)
  const attachedCount = tabs.filter((tab) => tab.attached).length

  return (
    <div data-settings-row="" className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium">
              {t('settings.browser.chromeBridge.liveControlHeading', 'Live Chrome Tab Control')}
            </p>
            {connected ? (
              <Badge variant="outline">
                {t('settings.browser.chromeBridge.tabSummary', '{{tabs}} tabs · {{attached}} CDP', {
                  tabs: tabs.length,
                  attached: attachedCount
                })}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {connected
              ? t(
                  'settings.browser.chromeBridge.liveControlDescription',
                  'Claim any logged-in tab into an Orca group, detach CDP to clear the banner, or stop all automation.'
                )
              : t(
                  'settings.browser.chromeBridge.waitingForExtension',
                  'Load the unpacked extension in Chrome and keep one Chrome window open to inspect live tabs.'
                )}
          </p>
        </div>
        {connected ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="shrink-0"
            disabled={busyAction !== null}
            onClick={() => onControlTab('stop_all')}
          >
            <OctagonX className="size-3.5" />
            {t('settings.browser.chromeBridge.stopAll', 'Stop all')}
          </Button>
        ) : null}
      </div>

      {connected && sessions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {sessions.map((session) => (
            <Badge key={session.sessionId} variant="secondary">
              {session.title} · {session.state} ({session.tabIds.length})
            </Badge>
          ))}
        </div>
      ) : null}

      {connected && visibleTabs.length > 0 ? (
        <div className="divide-y divide-border rounded-lg border border-border bg-background/60">
          {visibleTabs.map((tab) => (
            <div key={tab.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium">
                      {tab.title ||
                        tab.url ||
                        t('chromeBridge.tabNumber', 'Tab #{{id}}', { id: tab.id })}
                    </span>
                    {tab.attached ? (
                      <Badge variant="default">{t('chromeBridge.cdp', 'CDP')}</Badge>
                    ) : null}
                    {tab.active ? (
                      <Badge variant="outline">
                        {t('settings.browser.chromeBridge.activeTab', 'Active')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate font-mono text-2xs text-muted-foreground">{tab.url}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => onControlTab('claim', tab.id)}
                >
                  <Hand className="size-3.5" />
                  {t('settings.browser.chromeBridge.claim', 'Claim')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => onControlTab('focus', tab.id)}
                >
                  <ExternalLink className="size-3.5" />
                  {t('settings.browser.chromeBridge.focus', 'Focus')}
                </Button>
                {tab.attached ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyAction !== null}
                    onClick={() => onControlTab('detach', tab.id)}
                  >
                    <Unlink className="size-3.5" />
                    {t('settings.browser.chromeBridge.detach', 'Detach')}
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
