import { Copy, Plug, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import type {
  ChromeBridgeAgentIntegration,
  ChromeBridgeAgentTargetId
} from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { useTranslate } from '@/i18n/use-translate'

type ChromeBridgeAgentsCardProps = {
  agents: ChromeBridgeAgentIntegration[]
  replMcpPath: string
  mcpRuntime: { command: string; env: Record<string, string> }
  busyAgentId: ChromeBridgeAgentTargetId | null
  onToggleAgent: (agentId: ChromeBridgeAgentTargetId, enabled: boolean) => void
}

export function ChromeBridgeAgentsCard({
  agents,
  replMcpPath,
  mcpRuntime,
  busyAgentId,
  onToggleAgent
}: ChromeBridgeAgentsCardProps): React.JSX.Element {
  const t = useTranslate()

  const copyMcpSnippet = async (): Promise<void> => {
    const snippet = JSON.stringify(
      {
        mcpServers: {
          'orca-chrome-bridge': {
            command: mcpRuntime.command,
            args: [replMcpPath],
            ...(Object.keys(mcpRuntime.env).length > 0 ? { env: mcpRuntime.env } : {})
          }
        }
      },
      null,
      2
    )
    try {
      await navigator.clipboard.writeText(snippet)
      toast.message(
        t('settings.browser.chromeBridge.mcpCopied', 'Copied Persistent REPL MCP config')
      )
    } catch {
      toast.error(t('settings.browser.chromeBridge.copyFailed', 'Could not copy to clipboard'))
    }
  }

  return (
    <div data-settings-row="" className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">
            {t('settings.browser.chromeBridge.agentsHeading', 'Agent Persistent REPL MCP')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.browser.chromeBridge.agentsDescription',
              'Connect Cursor, Codex, and Trae CLI to the shared Chrome Bridge REPL (4 tools, cross-turn handles, AX diffs).'
            )}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={!replMcpPath}
          onClick={() => void copyMcpSnippet()}
        >
          <Copy className="size-3.5" />
          {t('settings.browser.chromeBridge.copyMcpJson', 'Copy MCP JSON')}
        </Button>
      </div>

      <div className="divide-y divide-border rounded-lg border border-border bg-background/60">
        {agents.map((agent) => {
          const busy = busyAgentId === agent.id
          return (
            <div key={agent.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{agent.label}</span>
                  <Badge variant={agent.configured ? 'secondary' : 'outline'}>
                    {agent.configured
                      ? t('settings.browser.chromeBridge.agentConfigured', 'Connected')
                      : agent.detected
                        ? t('settings.browser.chromeBridge.agentDetected', 'Detected')
                        : t('settings.browser.chromeBridge.agentNotFound', 'Not found')}
                  </Badge>
                </div>
                <p className="truncate font-mono text-2xs text-muted-foreground">
                  {agent.configPath}
                </p>
              </div>
              <Button
                type="button"
                variant={agent.configured ? 'ghost' : 'outline'}
                size="sm"
                className="shrink-0"
                disabled={busy || !replMcpPath}
                onClick={() => onToggleAgent(agent.id, !agent.configured)}
              >
                {agent.configured ? (
                  <>
                    <Unplug className="size-3.5" />
                    {t('settings.browser.chromeBridge.disconnect', 'Remove')}
                  </>
                ) : (
                  <>
                    <Plug className="size-3.5" />
                    {t('settings.browser.chromeBridge.connect', 'Connect')}
                  </>
                )}
              </Button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
