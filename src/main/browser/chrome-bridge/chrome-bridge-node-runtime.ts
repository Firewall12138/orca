import { app } from 'electron'

export function resolveChromeBridgeNodeRuntime(): {
  command: string
  env: Record<string, string>
} {
  return app.isPackaged
    ? { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
    : { command: process.env.ORCA_NODE_PATH || 'node', env: {} }
}
