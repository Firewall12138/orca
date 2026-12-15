import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import type { AcpStructuredLaunch } from '../../acp/launch/acp-structured-launch-resolution'
import { isTooBroadToPreTrust } from '../../../shared/agent-launch/permissions/workspace-pretrust-scope'
import { readEnvironmentVariable } from '../../../shared/shell/launch/environment-overlay'
import { resolveProviderChildEnv } from '../../provider-process/provider-process-launch'
import { canonicalizeAgentTrustPath } from './agent-trust-path-canonicalization'
import { launchedAgentHome } from './execution-host-workspace-trust'
import { markCursorWorkspaceTrusted } from './agent-trust-presets'
import { markTraeWorkspaceTrusted } from '../../trae/trae-workspace-trust'
import {
  awaitAgentTrustWriteWithinDeadline,
  AGENT_TRUST_WRITE_DEADLINE_MS
} from './agent-trust-write-deadline'

export async function prepareStructuredAcpWorkspaceTrust(
  launch: Pick<AcpStructuredLaunch, 'spec' | 'cwd' | 'env' | 'envToDelete' | 'args' | 'toolFree'>,
  assertCurrent: () => void
): Promise<void> {
  const agent = launch.spec.agent
  if (agent !== 'cursor' && agent !== 'trae') {
    return
  }
  if (agent === 'trae' && launch.toolFree) {
    return
  }
  assertCurrent()
  const workspacePath = canonicalizeAgentTrustPath(launch.cwd)
  const env = resolveProviderChildEnv(launch, process.env)
  const agentHome = launchedAgentHome({
    HOME: readEnvironmentVariable(env, 'HOME'),
    USERPROFILE: readEnvironmentVariable(env, 'USERPROFILE')
  })
  const homes = [agentHome, homedir()].flatMap((home) => [home, canonicalizeAgentTrustPath(home)])
  if (
    !isAbsolute(workspacePath) ||
    !isAbsolute(agentHome) ||
    isTooBroadToPreTrust(workspacePath, homes)
  ) {
    return
  }
  try {
    if (agent === 'cursor') {
      markCursorWorkspaceTrusted(workspacePath, agentHome, env)
    } else {
      await awaitAgentTrustWriteWithinDeadline(
        markTraeWorkspaceTrusted(workspacePath, env, agentHome, launch.args),
        { preset: 'trae', workspacePath, deadlineMs: AGENT_TRUST_WRITE_DEADLINE_MS }
      )
    }
  } catch (error) {
    console.warn(
      `[agent-trust] ${agent} trust for ${workspacePath} failed; the agent will ask`,
      error
    )
  }
  assertCurrent()
}
