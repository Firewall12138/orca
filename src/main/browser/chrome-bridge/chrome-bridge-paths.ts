import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import {
  CHROME_BRIDGE_NATIVE_HOST_NAME,
  type ChromeBridgeBrowserManifestStatus
} from '../../../shared/browser/chrome-bridge/chrome-bridge-types'

export type ChromeBridgeResolvedPaths = {
  baseDir: string
  extensionDir: string
  replMcpPath: string
  fallbackHostPath: string
  rustHostPath: string
  launcherPath: string
  policyPath: string
  socketDirs: string[]
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

export function resolveChromeBridgeSocketDirs(): string[] {
  const user = process.env.USER || process.env.USERNAME || 'user'
  const suffix = `orca-chrome-bridge-${user}`
  if (process.platform === 'win32') {
    return [path.join(os.tmpdir(), suffix)]
  }
  const preferred = path.join('/tmp', suffix)
  const fallback = path.join(os.tmpdir(), suffix)
  return preferred === fallback ? [preferred] : [preferred, fallback]
}

export async function resolveChromeBridgePaths(): Promise<ChromeBridgeResolvedPaths> {
  const baseDir = app.isPackaged
    ? path.join(process.resourcesPath, 'chrome-bridge')
    : path.join(app.getAppPath(), 'resources', 'chrome-bridge')

  const exeExt = process.platform === 'win32' ? '.exe' : ''
  const configDir = path.join(os.homedir(), '.config', 'orca-chrome-bridge')

  return {
    baseDir,
    extensionDir: path.join(baseDir, 'extension'),
    replMcpPath: path.join(baseDir, 'repl-mcp.mjs'),
    fallbackHostPath: path.join(baseDir, 'host-fallback.mjs'),
    rustHostPath: path.join(baseDir, 'bin', `orca-chrome-bridge-host${exeExt}`),
    launcherPath: path.join(
      configDir,
      process.platform === 'win32' ? 'orca-chrome-bridge-host.cmd' : 'orca-chrome-bridge-host.sh'
    ),
    policyPath: path.join(configDir, 'policy.json'),
    socketDirs: resolveChromeBridgeSocketDirs()
  }
}

export function getBrowserManifestTargets(): Omit<
  ChromeBridgeBrowserManifestStatus,
  'installed'
>[] {
  const home = os.homedir()
  const filename = `${CHROME_BRIDGE_NATIVE_HOST_NAME}.json`

  if (process.platform === 'darwin') {
    return [
      {
        browserFamily: 'chrome',
        label: 'Google Chrome',
        manifestPath: path.join(
          home,
          'Library',
          'Application Support',
          'Google',
          'Chrome',
          'NativeMessagingHosts',
          filename
        )
      },
      {
        browserFamily: 'edge',
        label: 'Microsoft Edge',
        manifestPath: path.join(
          home,
          'Library',
          'Application Support',
          'Microsoft Edge',
          'NativeMessagingHosts',
          filename
        )
      },
      {
        browserFamily: 'brave',
        label: 'Brave',
        manifestPath: path.join(
          home,
          'Library',
          'Application Support',
          'BraveSoftware',
          'Brave-Browser',
          'NativeMessagingHosts',
          filename
        )
      }
    ]
  }

  if (process.platform === 'linux') {
    return [
      {
        browserFamily: 'chrome',
        label: 'Google Chrome',
        manifestPath: path.join(home, '.config', 'google-chrome', 'NativeMessagingHosts', filename)
      },
      {
        browserFamily: 'chromium',
        label: 'Chromium',
        manifestPath: path.join(home, '.config', 'chromium', 'NativeMessagingHosts', filename)
      },
      {
        browserFamily: 'edge',
        label: 'Microsoft Edge',
        manifestPath: path.join(home, '.config', 'microsoft-edge', 'NativeMessagingHosts', filename)
      }
    ]
  }

  return []
}

export async function fileExists(target: string): Promise<boolean> {
  return pathExists(target)
}
