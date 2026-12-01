import { useState } from 'react'
import { Globe } from 'lucide-react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isWindowsUserAgent } from '@/app-shell/platform/user-agent-platform'
import type { ChromeBridgeApprovalDecision } from '../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { useAppStore } from '../../store/index'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { ChromeBridgeApprovalDialog } from './ChromeBridgeApprovalDialog'
import { ChromeBridgePopoverBody } from './ChromeBridgePopoverBody'
import { useChromeBridgeLive } from './use-chrome-bridge-live'
import { useTranslate } from '@/i18n/use-translate'

export function ChromeBridgeTitlebarPill(): React.JSX.Element | null {
  const t = useTranslate()
  const isDesktop = !isWebClientLocation() && !isWindowsUserAgent()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const live = useChromeBridgeLive(isDesktop)

  if (!isDesktop) {
    return null
  }

  const connected = live.status?.connected === true
  const attachedCount = (live.status?.tabs ?? []).filter((tab) => tab.attached).length
  const pendingApproval = live.status?.pendingApprovals[0] ?? null
  const pendingHandoff = live.status?.pendingHandoffs[0] ?? null
  const attentionCount =
    (live.status?.pendingApprovals.length ?? 0) + (live.status?.pendingHandoffs.length ?? 0)

  const handleControlTab = async (
    action: 'focus' | 'claim' | 'detach' | 'stop_all',
    tabId?: number
  ): Promise<void> => {
    setBusy(true)
    try {
      await live.controlTab(action, tabId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
  }

  const handleResolveApproval = async (
    approvalId: string,
    decision: ChromeBridgeApprovalDecision
  ): Promise<void> => {
    setBusy(true)
    try {
      await live.resolveApproval(approvalId, decision)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
  }

  const handleResolveHandoff = async (handoffId: string, resumed: boolean): Promise<void> => {
    setBusy(true)
    try {
      await live.resolveHandoff(handoffId, resumed)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
  }

  const openChromeBridgeSettings = (): void => {
    setOpen(false)
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'chrome-bridge', repoId: null })
    store.openSettingsPage()
  }

  const tooltipText =
    attentionCount > 0
      ? t('chromeBridge.titlebar.needsAttention', 'Chrome Bridge · {{count}} awaiting action', {
          count: attentionCount
        })
      : connected
        ? attachedCount > 0
          ? t('chromeBridge.titlebar.activeCdp', 'Chrome Bridge · {{count}} active CDP tab(s)', {
              count: attachedCount
            })
          : t('chromeBridge.titlebar.connected', 'Chrome Bridge connected')
        : t('chromeBridge.titlebar.offline', 'Chrome Bridge (disconnected)')

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (nextOpen) {
            void live.refresh()
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={
                  connected || attentionCount > 0
                    ? '[-webkit-app-region:no-drag] relative mr-1.5 inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-card/80 px-2 text-2xs font-medium text-foreground transition-colors hover:bg-accent'
                    : 'sidebar-toggle relative mr-1'
                }
                aria-label={tooltipText}
              >
                <Globe size={14} />
                {connected || attentionCount > 0 ? (
                  <span className="tabular-nums">
                    {attentionCount > 0
                      ? t('chromeBridge.titlebar.pillAttention', 'Chrome · {{count}}', {
                          count: attentionCount
                        })
                      : attachedCount > 0
                        ? t('chromeBridge.titlebar.pillCdp', 'Chrome · {{count}} CDP', {
                            count: attachedCount
                          })
                        : t('chromeBridge.titlebar.pillConnected', 'Chrome')}
                  </span>
                ) : null}
                {attentionCount > 0 ? (
                  <span aria-hidden className="size-2 rounded-full bg-agent-question" />
                ) : connected ? (
                  <span
                    aria-hidden
                    className={
                      attachedCount > 0
                        ? 'size-1.5 rounded-full bg-primary'
                        : 'size-1.5 rounded-full bg-muted-foreground'
                    }
                  />
                ) : null}
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {tooltipText}
          </TooltipContent>
        </Tooltip>

        <PopoverContent align="end" sideOffset={8} className="w-96">
          <ChromeBridgePopoverBody
            status={live.status}
            loading={live.loading}
            busy={busy}
            onRefresh={() => void live.refresh()}
            onControlTab={(action, tabId) => void handleControlTab(action, tabId)}
            onOpenSettings={openChromeBridgeSettings}
          />
        </PopoverContent>
      </Popover>

      <ChromeBridgeApprovalDialog
        approval={pendingApproval}
        handoff={pendingHandoff}
        busy={busy}
        onResolveApproval={(id, decision) => void handleResolveApproval(id, decision)}
        onResolveHandoff={(id, resumed) => void handleResolveHandoff(id, resumed)}
        onFocusTab={(tabId) => void handleControlTab('focus', tabId)}
      />
    </>
  )
}
