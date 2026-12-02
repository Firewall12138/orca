import { useCallback, useEffect, useState } from 'react'
import { Copy, Cpu, FolderOpen, RefreshCw, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import type {
  ChromeBridgeAgentTargetId,
  ChromeBridgePolicyConfig,
  ChromeBridgeStatus
} from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import { useAppStore } from '@/store/index'
import { matchesSettingsSearch } from '../../search/settings-search'
import {
  CHROME_BRIDGE_SETTINGS_TARGET_ID,
  getChromeBridgeSearchEntries
} from './chrome-bridge-search'
import { ChromeBridgeAgentsCard } from './ChromeBridgeAgentsCard'
import { ChromeBridgePolicyPanel } from './ChromeBridgePolicyPanel'
import { ChromeBridgeTabsPanel } from './ChromeBridgeTabsPanel'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

const CHROME_EXTENSIONS_URL = 'chrome://extensions'

export function ChromeBridgeSection({
  standalone = false
}: {
  standalone?: boolean
} = {}): React.JSX.Element | null {
  const t = useTranslate()
  const searchQuery = useAppStore((s) => s.settingsSearchQuery)
  const visible =
    !isWebClientLocation() &&
    !isWindowsUserAgent() &&
    (standalone || matchesSettingsSearch(searchQuery, getChromeBridgeSearchEntries()))
  const [status, setStatus] = useState<ChromeBridgeStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [installing, setInstalling] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [busyAgentId, setBusyAgentId] = useState<ChromeBridgeAgentTargetId | null>(null)
  const [busyTabAction, setBusyTabAction] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const next = await window.api.chromeBridge.getStatus()
      setStatus(next)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('settings.browser.chromeBridge.loadError', 'Could not load Chrome Bridge status')
      )
    }
    setLoading(false)
  }, [t])

  useEffect(() => {
    if (!visible) {
      return
    }
    void refresh()
  }, [refresh, visible])

  useEffect(() => {
    if (!visible) {
      return
    }
    const onFocus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    const unsubscribe = window.api.chromeBridge.onEvent((event) => {
      if (event.type !== 'timeline_entry') {
        void refresh()
      }
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      unsubscribe()
    }
  }, [refresh, visible])

  const installHost = async (): Promise<void> => {
    setInstalling(true)
    try {
      const next = await window.api.chromeBridge.installHost()
      setStatus(next)
      toast.message(
        t(
          'settings.browser.chromeBridge.hostInstalled',
          'Installed Chrome Bridge native host. Load the extension in chrome://extensions.'
        )
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setInstalling(false)
  }

  const openExtensionFolder = async (): Promise<void> => {
    const dir = await window.api.chromeBridge.openExtensionFolder()
    if (dir) {
      toast.message(
        t(
          'settings.browser.chromeBridge.openedExtensionDir',
          'Opened extension folder. Enable Developer Mode in chrome://extensions and click Load unpacked.'
        )
      )
    }
  }

  const copyExtensionUrl = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(CHROME_EXTENSIONS_URL)
      toast.message(
        t('settings.browser.chromeBridge.copiedExtensionsUrl', 'Copied chrome://extensions')
      )
    } catch {
      toast.error(t('settings.browser.chromeBridge.copyFailed', 'Could not copy to clipboard'))
    }
  }

  const handleToggleAgent = async (
    agentId: ChromeBridgeAgentTargetId,
    enabled: boolean
  ): Promise<void> => {
    setBusyAgentId(agentId)
    try {
      const next = await window.api.chromeBridge.setAgentIntegration({ agentId, enabled })
      setStatus(next)
      toast.message(
        enabled
          ? t('settings.browser.chromeBridge.agentEnabled', 'Connected agent to Chrome Bridge MCP')
          : t('settings.browser.chromeBridge.agentDisabled', 'Removed Chrome Bridge MCP from agent')
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusyAgentId(null)
  }

  const handleSavePolicy = async (nextPolicy: ChromeBridgePolicyConfig): Promise<void> => {
    setSavingPolicy(true)
    try {
      const next = await window.api.chromeBridge.updatePolicy(nextPolicy)
      setStatus(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setSavingPolicy(false)
  }

  const handleControlTab = async (
    action: 'focus' | 'claim' | 'detach' | 'stop_all',
    tabId?: number
  ): Promise<void> => {
    setBusyTabAction(`${action}:${tabId ?? 'all'}`)
    try {
      const next = await window.api.chromeBridge.controlTab({ action, tabId })
      setStatus(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusyTabAction(null)
  }

  const manifestInstalled = status?.browsers.some((b) => b.installed) ?? false
  const engineLabel =
    status?.activeEngine === 'rust'
      ? t('settings.browser.chromeBridge.engineRust', 'Rust Native')
      : status?.activeEngine === 'node-fallback'
        ? t('settings.browser.chromeBridge.engineNode', 'Node Fallback')
        : t('chromeBridge.popover.offline', 'Offline')

  if (!visible) {
    return null
  }

  return (
    <SettingsGroup
      id={standalone ? undefined : CHROME_BRIDGE_SETTINGS_TARGET_ID}
      title={t('settings.browser.chromeBridge.sectionTitle', 'External Chrome Bridge')}
      description={t(
        'settings.browser.chromeBridge.sectionDescription',
        'Drive your logged-in Chrome tabs in the background using dual-lane scripting, CDP input, AXTree diffs, and a persistent JS REPL MCP.'
      )}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          {t('settings.browser.chromeBridge.refresh', 'Refresh')}
        </Button>
      }
    >
      <div data-settings-row="" className="space-y-3 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Cpu className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium">
                {status?.connected
                  ? t('settings.browser.chromeBridge.statusConnected', 'Chrome extension connected')
                  : manifestInstalled
                    ? t(
                        'settings.browser.chromeBridge.statusWaiting',
                        'Native host installed — waiting for Chrome extension'
                      )
                    : t(
                        'settings.browser.chromeBridge.statusNotInstalled',
                        'Native host not installed'
                      )}
              </span>
              <Badge variant={status?.connected ? 'default' : 'outline'}>{engineLabel}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {status?.rustBinaryBuilt
                ? t(
                    'settings.browser.chromeBridge.rustReady',
                    'Rust native host binary is built for sub-millisecond AX diffs and adaptive JPEG scaling.'
                  )
                : t(
                    'settings.browser.chromeBridge.fallbackNote',
                    'Running with the Node fallback host. Install Rust and run build-chrome-bridge.mjs to enable the native Rust host.'
                  )}
            </p>
            {status?.extensionId ? (
              <p className="font-mono text-2xs text-muted-foreground">
                {t('settings.browser.chromeBridge.extensionIdLabel', 'Extension ID: {{id}}', {
                  id: status.extensionId
                })}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={manifestInstalled ? 'outline' : 'default'}
              size="sm"
              disabled={installing || !status?.extensionBuilt}
              onClick={() => void installHost()}
            >
              <Wrench className="size-3.5" />
              {manifestInstalled
                ? t('settings.browser.chromeBridge.reinstallHost', 'Reinstall host')
                : t('settings.browser.chromeBridge.installHost', 'Install native host')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!status?.extensionBuilt}
              onClick={() => void openExtensionFolder()}
            >
              <FolderOpen className="size-3.5" />
              {t('settings.browser.chromeBridge.openExtensionDir', 'Open extension folder')}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void copyExtensionUrl()}>
              <Copy className="size-3.5" />
              {CHROME_EXTENSIONS_URL}
            </Button>
          </div>
        </div>
      </div>

      {status ? (
        <>
          <ChromeBridgeTabsPanel
            connected={status.connected}
            tabs={status.tabs}
            sessions={status.sessions}
            busyAction={busyTabAction}
            onControlTab={(action, tabId) => void handleControlTab(action, tabId)}
          />
          <ChromeBridgeAgentsCard
            agents={status.agents}
            replMcpPath={status.replMcpPath}
            mcpRuntime={status.mcpRuntime}
            busyAgentId={busyAgentId}
            onToggleAgent={(agentId, enabled) => void handleToggleAgent(agentId, enabled)}
          />
          <ChromeBridgePolicyPanel
            policy={status.policy}
            saving={savingPolicy}
            onSavePolicy={(nextPolicy) => void handleSavePolicy(nextPolicy)}
          />
        </>
      ) : null}
    </SettingsGroup>
  )
}
