import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  CHROME_BRIDGE_MCP_SERVER_NAME,
  type ChromeBridgeAgentIntegration,
  type ChromeBridgeAgentTargetId
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { fileExists } from './chrome-bridge-paths'
import { resolveChromeBridgeNodeRuntime } from './chrome-bridge-node-runtime'

type AgentTargetSpec = {
  id: ChromeBridgeAgentTargetId
  label: string
  kind: 'json' | 'toml'
  detectDir: string
  configPath: string
}

function getAgentTargetSpecs(): AgentTargetSpec[] {
  const home = os.homedir()
  return [
    {
      id: 'cursor',
      label: 'Cursor',
      kind: 'json',
      detectDir: path.join(home, '.cursor'),
      configPath: path.join(home, '.cursor', 'mcp.json')
    },
    {
      id: 'codex',
      label: 'Codex',
      kind: 'toml',
      detectDir: path.join(home, '.codex'),
      configPath: path.join(home, '.codex', 'config.toml')
    },
    {
      id: 'trae-cli',
      label: 'Trae CLI',
      kind: 'toml',
      detectDir: path.join(home, '.trae'),
      configPath: path.join(home, '.trae', 'traecli.toml')
    }
  ]
}

const TOML_SECTION_HEADER = `[mcp_servers."${CHROME_BRIDGE_MCP_SERVER_NAME}"]`
const TOML_SECTION_REGEX = new RegExp(
  `\\n?\\[mcp_servers\\.(?:"${CHROME_BRIDGE_MCP_SERVER_NAME}"|${CHROME_BRIDGE_MCP_SERVER_NAME})\\][\\s\\S]*?(?=\\n\\[|$)`,
  'g'
)

export async function inspectChromeBridgeAgents(): Promise<ChromeBridgeAgentIntegration[]> {
  const specs = getAgentTargetSpecs()
  return Promise.all(
    specs.map(async (spec) => {
      const detected = await fileExists(spec.detectDir)
      let configured = false
      if (await fileExists(spec.configPath)) {
        try {
          const text = await fs.readFile(spec.configPath, 'utf8')
          if (spec.kind === 'json') {
            const parsed: { mcpServers?: Record<string, unknown> } = JSON.parse(text)
            configured = Boolean(parsed?.mcpServers?.[CHROME_BRIDGE_MCP_SERVER_NAME])
          } else {
            configured =
              text.includes(`[mcp_servers.${CHROME_BRIDGE_MCP_SERVER_NAME}]`) ||
              text.includes(TOML_SECTION_HEADER)
          }
        } catch {
          configured = false
        }
      }
      return {
        id: spec.id,
        label: spec.label,
        configPath: spec.configPath,
        detected,
        configured
      }
    })
  )
}

export async function syncChromeBridgeAgentMcp(
  agentId: ChromeBridgeAgentTargetId,
  enabled: boolean,
  replMcpPath: string
): Promise<void> {
  const spec = getAgentTargetSpecs().find((item) => item.id === agentId)
  if (!spec) {
    throw new Error(`Unsupported agent target: ${agentId}`)
  }

  await fs.mkdir(path.dirname(spec.configPath), { recursive: true })
  const runtime = resolveChromeBridgeNodeRuntime()

  if (spec.kind === 'json') {
    let parsed: { mcpServers?: Record<string, unknown> } = {}
    if (await fileExists(spec.configPath)) {
      const raw = await fs.readFile(spec.configPath, 'utf8')
      parsed = JSON.parse(raw)
    }
    const servers = { ...parsed.mcpServers }
    if (enabled) {
      servers[CHROME_BRIDGE_MCP_SERVER_NAME] = {
        command: runtime.command,
        args: [replMcpPath],
        ...(Object.keys(runtime.env).length > 0 ? { env: runtime.env } : {})
      }
    } else {
      delete servers[CHROME_BRIDGE_MCP_SERVER_NAME]
    }
    await fs.writeFile(
      spec.configPath,
      `${JSON.stringify({ ...parsed, mcpServers: servers }, null, 2)}\n`,
      'utf8'
    )
    return
  }

  let content = ''
  if (await fileExists(spec.configPath)) {
    content = await fs.readFile(spec.configPath, 'utf8')
  }
  const stripped = content.replace(TOML_SECTION_REGEX, '').trimEnd()
  if (!enabled) {
    await fs.writeFile(spec.configPath, stripped ? `${stripped}\n` : '', 'utf8')
    return
  }

  const escapedCmd = JSON.stringify(runtime.command)
  const escapedArg = JSON.stringify(replMcpPath)
  const block = [
    '',
    TOML_SECTION_HEADER,
    `command = ${escapedCmd}`,
    `args = [${escapedArg}]`,
    ...(Object.keys(runtime.env).length > 0
      ? [
          `env = { ${Object.entries(runtime.env)
            .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
            .join(', ')} }`
        ]
      : []),
    ''
  ].join('\n')
  await fs.writeFile(spec.configPath, `${stripped}\n${block}`, 'utf8')
}
