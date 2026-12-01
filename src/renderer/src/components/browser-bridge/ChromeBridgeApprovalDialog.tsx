import { ShieldAlert, UserCheck } from 'lucide-react'
import type {
  ChromeBridgeApprovalDecision,
  ChromeBridgePendingApproval,
  ChromeBridgePendingHandoff
} from '../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

type ChromeBridgeApprovalDialogProps = {
  approval: ChromeBridgePendingApproval | null
  handoff: ChromeBridgePendingHandoff | null
  busy: boolean
  onResolveApproval: (approvalId: string, decision: ChromeBridgeApprovalDecision) => void
  onResolveHandoff: (handoffId: string, resumed: boolean) => void
  onFocusTab: (tabId: number) => void
}

export function ChromeBridgeApprovalDialog({
  approval,
  handoff,
  busy,
  onResolveApproval,
  onResolveHandoff,
  onFocusTab
}: ChromeBridgeApprovalDialogProps): React.JSX.Element | null {
  const t = useTranslate()

  if (approval) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) {
            onResolveApproval(approval.approvalId, 'deny')
          }
        }}
      >
        <DialogContent surface="security" className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <ShieldAlert className="size-4 text-destructive" />
                {t('chromeBridge.approval.title', 'Approve browser write action')}
              </span>
            </DialogTitle>
            <DialogDescription>
              {t(
                'chromeBridge.approval.description',
                'An agent requested a mutating browser action on a guarded domain.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t('chromeBridge.approval.domain', 'Domain')}
              </span>
              <Badge variant="outline">
                {approval.domain || t('chromeBridge.unknownDomain', 'Unknown domain')}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t('chromeBridge.approval.action', 'Action')}
              </span>
              <span className="font-mono text-foreground">{approval.summary}</span>
            </div>
            <p className="truncate font-mono text-2xs text-muted-foreground">{approval.url}</p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onResolveApproval(approval.approvalId, 'deny')}
            >
              {t('chromeBridge.approval.deny', 'Deny')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => onResolveApproval(approval.approvalId, 'trust_domain')}
            >
              {t('chromeBridge.approval.trustDomain', 'Trust domain')}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={busy}
              onClick={() => onResolveApproval(approval.approvalId, 'allow_once')}
            >
              {t('chromeBridge.approval.allowOnce', 'Allow once')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  if (handoff) {
    return (
      <Dialog open onOpenChange={() => {}}>
        <DialogContent surface="security" className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <UserCheck className="size-4 text-primary" />
                {t('chromeBridge.handoff.title', 'Browser handoff needed')}
              </span>
            </DialogTitle>
            <DialogDescription>
              {t(
                'chromeBridge.handoff.description',
                'Complete the manual step in Chrome, then hand control back to the agent.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <p className="font-medium text-foreground">{handoff.reason}</p>
            <p className="font-mono text-2xs text-muted-foreground">
              {t('chromeBridge.tabNumber', 'Tab #{{id}}', { id: handoff.tabId })}
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onResolveHandoff(handoff.handoffId, false)}
            >
              {t('chromeBridge.handoff.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onFocusTab(handoff.tabId)}
            >
              {t('chromeBridge.handoff.focusChrome', 'Focus Chrome')}
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={busy}
              onClick={() => onResolveHandoff(handoff.handoffId, true)}
            >
              {t('chromeBridge.handoff.resume', 'Hand back to agent')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return null
}
