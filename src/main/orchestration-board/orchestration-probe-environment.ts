import { homedir } from 'node:os'
import { join } from 'node:path'
export function buildHydratedProbeEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') {
      env[k] = v
    }
  }
  if (process.platform === 'win32') {
    return env
  }
  const home = homedir()
  const extraDirs = [
    join(home, '.local', 'bin'),
    join(home, '.bitscli', 'bin'),
    join(home, '.devflow-cli', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]
  const existing = (env.PATH ?? '').split(':').filter(Boolean)
  env.PATH = [...extraDirs, ...existing]
    .filter((dir, idx, arr) => dir.length > 0 && arr.indexOf(dir) === idx)
    .join(':')
  return env
}
