import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

function resolveSocketDirs(): string[] {
  const user = process.env.USER || process.env.USERNAME || 'user'
  const suffix = `orca-chrome-bridge-${user}`
  if (process.platform === 'win32') {
    return [path.join(os.tmpdir(), suffix)]
  }
  const preferred = path.join('/tmp', suffix)
  const fallback = path.join(os.tmpdir(), suffix)
  return preferred === fallback ? [preferred] : [preferred, fallback]
}

async function discoverSockets(): Promise<string[]> {
  const found: string[] = []
  for (const dir of resolveSocketDirs()) {
    try {
      const entries = await fs.readdir(dir)
      found.push(
        ...entries
          .filter((name) => name.startsWith('host-') && name.endsWith('.sock'))
          .sort()
          .toReversed()
          .map((name) => path.join(dir, name))
      )
    } catch {
      // Directory may not exist yet.
    }
  }
  return found
}

export async function callChromeBridgeCli<T>(
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 60_000
): Promise<T> {
  if (process.platform === 'win32') {
    throw new Error('Chrome Bridge native host is not supported on Windows')
  }
  const sockets = await discoverSockets()
  if (sockets.length === 0) {
    throw new Error(
      'No active Orca Chrome Bridge host found. Ensure the Orca Chrome Bridge extension is loaded in Chrome.'
    )
  }
  let lastError: Error | null = null
  for (const sockPath of sockets) {
    try {
      return await sendFrame<T>(sockPath, method, params, timeoutMs)
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }
  }
  throw lastError ?? new Error('Chrome Bridge host did not respond.')
}

function sendFrame<T>(
  sockPath: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const sock = net.createConnection(sockPath)
    let buf = Buffer.alloc(0)
    let settled = false

    const finish = (settle: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      sock.destroy()
      settle()
    }

    const fail = (error: Error) => finish(() => reject(error))

    const timer = setTimeout(() => {
      fail(new Error(`Chrome Bridge RPC timed out on ${method}`))
    }, timeoutMs)

    sock.once('error', (err) => fail(err))
    sock.once('connect', () => {
      const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), 'utf8')
      const header = Buffer.allocUnsafe(4)
      header.writeUInt32LE(payload.length, 0)
      sock.write(Buffer.concat([header, payload]))
    })

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (buf.length < 4) {
        return
      }
      const len = buf.readUInt32LE(0)
      if (buf.length < 4 + len) {
        return
      }
      const frame = buf.subarray(4, 4 + len)
      try {
        const parsed: {
          result?: T
          error?: { message?: string }
        } = JSON.parse(frame.toString('utf8'))
        if (parsed.error) {
          fail(new Error(parsed.error.message ?? 'Chrome Bridge error'))
        } else {
          const result = parsed.result
          if (result === undefined) {
            fail(new Error('Missing Chrome Bridge RPC result'))
          } else {
            finish(() => resolve(result))
          }
        }
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)))
      }
    })

    sock.once('end', () => fail(new Error('Chrome Bridge host closed connection')))
  })
}
