import { useState } from 'react'
import { Globe, RefreshCw, Search, Settings } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import type { ChromeBridgeTabInfo } from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { useAppStore } from '@/store/index'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

export function formatChromeTabReference(tab: ChromeBridgeTabInfo): string {
  const safeTitle = (tab.title || tab.url || `Tab #${tab.id}`).replace(/\s+/g, ' ').trim()
  return `[Chrome Tab #${tab.id} · "${safeTitle}" (${tab.url})]`
}

/** Composer button to insert a live external Chrome tab reference into the active chat draft. */
export function NativeChatChromeTabButton({
  disabled,
  onSelectTab
}: {
  disabled?: boolean
  onSelectTab: (tab: ChromeBridgeTabInfo) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const isDesktop = !isWebClientLocation() && !isWindowsUserAgent()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [connected, setConnected] = useState(false)
  const [tabs, setTabs] = useState<ChromeBridgeTabInfo[]>([])
  const [query, setQuery] = useState('')

  if (!isDesktop) {
    return null
  }

  const loadTabs = async (): Promise<void> => {
    setLoading(true)
    try {
      const status = await window.api.chromeBridge.getStatus()
      setConnected(status.connected)
      setTabs(
        status.tabs.filter(
          (tab) => !tab.url.startsWith('chrome://') && !tab.url.startsWith('chrome-extension://')
        )
      )
    } catch {
      setConnected(false)
      setTabs([])
    }
    setLoading(false)
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredTabs = normalizedQuery
    ? tabs.filter(
        (tab) =>
          tab.title.toLowerCase().includes(normalizedQuery) ||
          tab.url.toLowerCase().includes(normalizedQuery)
      )
    : tabs

  const openBridgeSettings = (): void => {
    setOpen(false)
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'chrome-bridge', repoId: null })
    store.openSettingsPage()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (nextOpen) {
          setQuery('')
          void loadTabs()
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('components.native-chat.chromeTab.buttonLabel', 'Mention Chrome tab')}
              disabled={disabled}
              className="pointer-coarse:size-11"
            >
              <Globe className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {t('components.native-chat.chromeTab.buttonLabel', 'Mention Chrome tab')}
        </TooltipContent>
      </Tooltip>

      <PopoverContent side="top" align="start" sideOffset={8} className="w-80">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium">
              {t('components.native-chat.chromeTab.pickerTitle', 'Reference a Chrome tab')}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={loading}
                onClick={() => void loadTabs()}
                aria-label={t('chromeBridge.popover.refresh', 'Refresh')}
              >
                <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={openBridgeSettings}
                aria-label={t('chromeBridge.popover.settings', 'Settings')}
              >
                <Settings className="size-3.5" />
              </Button>
            </div>
          </div>

          {!connected && !loading ? (
            <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-2.5">
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.native-chat.chromeTab.disconnected',
                  'Chrome Bridge is not connected yet. Open Chrome Bridge settings to connect your Chrome extension.'
                )}
              </p>
              <Button type="button" variant="outline" size="xs" onClick={openBridgeSettings}>
                {t('chromeBridge.popover.openSettings', 'Open Chrome Bridge settings')}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t(
                    'components.native-chat.chromeTab.searchPlaceholder',
                    'Filter Chrome tabs...'
                  )}
                />
              </div>

              <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background/70 scrollbar-sleek">
                {filteredTabs.length === 0 ? (
                  <p className="px-2.5 py-3 text-xs text-muted-foreground">
                    {loading
                      ? t('components.native-chat.chromeTab.loading', 'Loading Chrome tabs...')
                      : t('components.native-chat.chromeTab.empty', 'No matching Chrome tabs.')}
                  </p>
                ) : (
                  filteredTabs.slice(0, 20).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(tab)
                        setOpen(false)
                      }}
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-accent"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium">
                            {tab.title ||
                              tab.url ||
                              t('chromeBridge.tabNumber', 'Tab #{{id}}', { id: tab.id })}
                          </span>
                          {tab.active ? (
                            <Badge variant="outline">
                              {t('settings.browser.chromeBridge.activeTab', 'Active')}
                            </Badge>
                          ) : null}
                          {tab.attached ? (
                            <Badge variant="default">{t('chromeBridge.cdp', 'CDP')}</Badge>
                          ) : null}
                        </div>
                        <p className="truncate font-mono text-3xs text-muted-foreground">
                          {tab.url}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
