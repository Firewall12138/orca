import { useState } from 'react'
import { Plus, Shield, Trash2 } from 'lucide-react'
import type {
  ChromeBridgePolicyAction,
  ChromeBridgePolicyConfig
} from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select'
import { Switch } from '../../../ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

type ChromeBridgePolicyPanelProps = {
  policy: ChromeBridgePolicyConfig
  saving: boolean
  onSavePolicy: (next: ChromeBridgePolicyConfig) => void
}

const IDLE_DETACH_OPTIONS = [10_000, 20_000, 30_000, 60_000]
const DOMAIN_PATTERN_EXAMPLE = '*.example.com'

function isPolicyAction(value: string): value is ChromeBridgePolicyAction {
  return value === 'allow' || value === 'confirm_write' || value === 'deny'
}

export function ChromeBridgePolicyPanel({
  policy,
  saving,
  onSavePolicy
}: ChromeBridgePolicyPanelProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const seconds = new Intl.NumberFormat(intlLocale, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'short'
  })
  const [patternDraft, setPatternDraft] = useState('')
  const [actionDraft, setActionDraft] = useState<ChromeBridgePolicyAction>('confirm_write')

  const addRule = (): void => {
    const cleaned = patternDraft.trim().toLowerCase()
    if (!cleaned) {
      return
    }
    const filtered = policy.rules.filter((r) => r.pattern !== cleaned)
    onSavePolicy({
      ...policy,
      rules: [...filtered, { pattern: cleaned, action: actionDraft }]
    })
    setPatternDraft('')
  }

  const removeRule = (pattern: string): void => {
    onSavePolicy({
      ...policy,
      rules: policy.rules.filter((r) => r.pattern !== pattern)
    })
  }

  const actionLabel = (action: ChromeBridgePolicyAction): string => {
    if (action === 'allow') {
      return t('settings.browser.chromeBridge.policyAllow', 'Allow')
    }
    if (action === 'confirm_write') {
      return t('settings.browser.chromeBridge.policyConfirmWrite', 'Confirm write')
    }
    return t('settings.browser.chromeBridge.policyDeny', 'Deny')
  }

  return (
    <div data-settings-row="" className="space-y-4 py-4">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {t('settings.browser.chromeBridge.lightLaneLabel', 'Zero-banner light read lane')}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.browser.chromeBridge.lightLaneDesc',
                'Read AX snapshots via chrome.scripting first so the Chrome debugger banner stays hidden.'
              )}
            </p>
          </div>
          <Switch
            checked={policy.preferLightLane}
            disabled={saving}
            onCheckedChange={(checked) => onSavePolicy({ ...policy, preferLightLane: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {t(
                'settings.browser.chromeBridge.virtualCursorLabel',
                'Virtual cursor & takeover chip'
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.browser.chromeBridge.virtualCursorDesc',
                'Show an in-page pointer and one-click Take Over button. Automatically hidden during clicks and screenshots.'
              )}
            </p>
          </div>
          <Switch
            checked={policy.showVirtualCursor}
            disabled={saving}
            onCheckedChange={(checked) => onSavePolicy({ ...policy, showVirtualCursor: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {t('settings.browser.chromeBridge.idleDetachLabel', 'Auto-detach debugger timeout')}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.browser.chromeBridge.idleDetachDesc',
                'Automatically release chrome.debugger after idle periods to clear the debugging banner.'
              )}
            </p>
          </div>
          <Select
            value={String(policy.idleDetachMs)}
            disabled={saving}
            onValueChange={(value) => onSavePolicy({ ...policy, idleDetachMs: Number(value) })}
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IDLE_DETACH_OPTIONS.map((opt) => (
                <SelectItem key={opt} value={String(opt)}>
                  {seconds.format(opt / 1_000)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2.5 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-muted-foreground" />
            <p className="text-sm font-medium">
              {t('settings.browser.chromeBridge.domainPolicyHeading', 'Local Domain Guardrails')}
            </p>
          </div>
          <Select
            value={policy.defaultAction}
            disabled={saving}
            onValueChange={(value) => {
              if (isPolicyAction(value)) {
                onSavePolicy({ ...policy, defaultAction: value })
              }
            }}
          >
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="allow">
                {t('settings.browser.chromeBridge.defaultAllow', 'Default: Allow')}
              </SelectItem>
              <SelectItem value="confirm_write">
                {t('settings.browser.chromeBridge.defaultConfirm', 'Default: Confirm write')}
              </SelectItem>
              <SelectItem value="deny">
                {t('settings.browser.chromeBridge.defaultDeny', 'Default: Deny')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.browser.chromeBridge.domainPolicyDesc',
            'Zero-latency local rules (no cloud URL checks). Supports wildcards like *.example.com or *.example.org.'
          )}
        </p>

        <div className="flex items-center gap-2">
          <Input
            value={patternDraft}
            disabled={saving}
            placeholder={DOMAIN_PATTERN_EXAMPLE}
            onChange={(e) => setPatternDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addRule()
              }
            }}
          />
          <Select
            value={actionDraft}
            disabled={saving}
            onValueChange={(value) => {
              if (isPolicyAction(value)) {
                setActionDraft(value)
              }
            }}
          >
            <SelectTrigger className="w-36 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="allow">{actionLabel('allow')}</SelectItem>
              <SelectItem value="confirm_write">{actionLabel('confirm_write')}</SelectItem>
              <SelectItem value="deny">{actionLabel('deny')}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={saving || !patternDraft.trim()}
            onClick={addRule}
          >
            <Plus className="size-3.5" />
            {t('settings.browser.chromeBridge.addRule', 'Add')}
          </Button>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border bg-background/60">
          {policy.rules.map((rule) => (
            <div key={rule.pattern} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-xs">{rule.pattern}</span>
                <Badge variant={rule.action === 'deny' ? 'destructive' : 'outline'}>
                  {actionLabel(rule.action)}
                </Badge>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => removeRule(rule.pattern)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
