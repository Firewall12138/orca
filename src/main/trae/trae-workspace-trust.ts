import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { markCodexProjectTrusted } from '../agent-launch/trust/agent-trust-presets'
import { resolveTraeSharedHome } from './trae-cli-home'

export function traeWorkspaceTrustConfigFiles(
  env: NodeJS.ProcessEnv,
  homePath: string,
  args: readonly string[] = []
): string[] {
  const shared = resolveTraeSharedHome(env, homePath)
  const files = [join(shared, 'traecli.toml')]
  let profile: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--') {
      break
    }
    if (arg === '--profile' || arg === '-p') {
      profile = args[++index]
    } else if (arg.startsWith('--profile=') || arg.startsWith('-p=')) {
      profile = arg.slice(arg.indexOf('=') + 1)
    } else if (arg.startsWith('-p') && !arg.startsWith('--') && arg.length > 2) {
      profile = arg.slice(2)
    }
  }
  if (profile && profile !== '.' && profile !== '..' && !/[\\/:*?"<>|\0]/.test(profile)) {
    const file = join(shared, `${profile}.traecli.toml`)
    if (existsSync(file)) {
      files.push(file)
    }
  }
  return files
}

export function markTraeWorkspaceTrusted(
  workspacePath: string,
  env: NodeJS.ProcessEnv,
  homePath: string,
  args?: readonly string[]
): Promise<void> {
  // TRAE uses the same projects.<path>.trust_level tables and conditional TOML publication.
  return markCodexProjectTrusted(workspacePath, traeWorkspaceTrustConfigFiles(env, homePath, args))
}
