import { safeStorage } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { boardFeishuSecretPath } from './orchestration-board-store'

export async function writeEncryptedFeishuSecret(secret: string): Promise<void> {
  const target = boardFeishuSecretPath()
  await mkdir(dirname(target), { recursive: true })
  const payload = safeStorage.isEncryptionAvailable()
    ? JSON.stringify({
        encrypted: true,
        data: safeStorage.encryptString(secret).toString('base64')
      })
    : JSON.stringify({ encrypted: false, data: secret })
  await writeFile(target, payload, 'utf8')
}

export async function readEncryptedFeishuSecret(): Promise<string | null> {
  try {
    const raw = JSON.parse(await readFile(boardFeishuSecretPath(), 'utf8')) as {
      encrypted?: boolean
      data?: string
    }
    if (!raw.data) {
      return null
    }
    if (raw.encrypted && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(raw.data, 'base64'))
    }
    return raw.data
  } catch {
    return null
  }
}
