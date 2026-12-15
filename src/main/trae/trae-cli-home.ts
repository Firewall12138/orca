import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveAbsoluteDirOverride } from '../../shared/file-access/absolute-dir-override'
import { readEnvironmentVariable } from '../../shared/shell/launch/environment-overlay'

export function resolveTraeCliHome(
  env: NodeJS.ProcessEnv = process.env,
  homePath = homedir()
): string {
  const shared = resolveTraeSharedHome(env, homePath)
  return resolveAbsoluteDirOverride(
    readEnvironmentVariable(env, 'TRAECLI_HOME'),
    join(shared, 'cli')
  )
}

export function resolveTraeSharedHome(
  env: NodeJS.ProcessEnv = process.env,
  homePath = homedir()
): string {
  return resolveAbsoluteDirOverride(
    readEnvironmentVariable(env, 'TRAE_HOME'),
    join(homePath, '.trae')
  )
}
