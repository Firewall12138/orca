import { useCallback, useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type {
  ChromeBridgeApprovalDecision,
  ChromeBridgeEvent,
  ChromeBridgeStatus
} from '../../../../shared/browser/chrome-bridge/chrome-bridge-types'

export type ChromeBridgeLiveState = {
  status: ChromeBridgeStatus | null
  loading: boolean
  refresh: () => Promise<void>
  controlTab: (action: 'focus' | 'claim' | 'detach' | 'stop_all', tabId?: number) => Promise<void>
  resolveApproval: (approvalId: string, decision: ChromeBridgeApprovalDecision) => Promise<void>
  resolveHandoff: (handoffId: string, resumed: boolean) => Promise<void>
}

export function useChromeBridgeLive(enabled = true): ChromeBridgeLiveState {
  const isDesktop = !isWebClientLocation()
  const active = enabled && isDesktop
  const [status, setStatus] = useState<ChromeBridgeStatus | null>(null)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    if (!active) {
      return
    }
    setLoading(true)
    try {
      const next = await window.api.chromeBridge.getStatus()
      setStatus(next)
    } catch {
      // Host may not be installed yet.
    }
    setLoading(false)
  }, [active])

  useEffect(() => {
    if (!active) {
      return
    }
    void refresh()
    const unsubscribe = window.api.chromeBridge.onEvent((event: ChromeBridgeEvent) => {
      if (event.type === 'timeline_entry') {
        const entry = event.payload
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                connected: true,
                timeline: [entry, ...prev.timeline.filter((item) => item.id !== entry.id)].slice(
                  0,
                  50
                )
              }
            : prev
        )
        return
      }
      if (event.type === 'approval_requested') {
        const ticket = event.payload
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                connected: true,
                pendingApprovals: [
                  ticket,
                  ...prev.pendingApprovals.filter((a) => a.approvalId !== ticket.approvalId)
                ]
              }
            : prev
        )
        return
      }
      if (event.type === 'approval_resolved') {
        const id = String(event.payload.approvalId ?? '')
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                pendingApprovals: prev.pendingApprovals.filter((a) => a.approvalId !== id)
              }
            : prev
        )
        return
      }
      if (event.type === 'handoff_requested') {
        const ticket = event.payload
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                connected: true,
                pendingHandoffs: [
                  ticket,
                  ...prev.pendingHandoffs.filter((h) => h.handoffId !== ticket.handoffId)
                ]
              }
            : prev
        )
        return
      }
      if (event.type === 'handoff_resolved') {
        const id = String(event.payload.handoffId ?? '')
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                pendingHandoffs: prev.pendingHandoffs.filter((h) => h.handoffId !== id)
              }
            : prev
        )
        return
      }
      void refresh()
    })
    return unsubscribe
  }, [active, refresh])

  const controlTab = useCallback(
    async (action: 'focus' | 'claim' | 'detach' | 'stop_all', tabId?: number): Promise<void> => {
      const next = await window.api.chromeBridge.controlTab({ action, tabId })
      setStatus(next)
    },
    []
  )

  const resolveApproval = useCallback(
    async (approvalId: string, decision: ChromeBridgeApprovalDecision): Promise<void> => {
      const next = await window.api.chromeBridge.resolveApproval({ approvalId, decision })
      setStatus(next)
    },
    []
  )

  const resolveHandoff = useCallback(async (handoffId: string, resumed: boolean): Promise<void> => {
    const next = await window.api.chromeBridge.resolveHandoff({ handoffId, resumed })
    setStatus(next)
  }, [])

  return { status, loading, refresh, controlTab, resolveApproval, resolveHandoff }
}
