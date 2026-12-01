import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'

type RpcEnvelope<T> = {
  jsonrpc: '2.0'
  id: number
  result?: T
  error?: { code: number; message: string }
}

export async function listActiveSocketPaths(socketDirs: string[]): Promise<string[]> {
  const results: string[] = []
  for (const dir of socketDirs) {
    try {
      const entries = await fs.readdir(dir)
      const matched = entries
        .filter((name) => name.startsWith('host-') && name.endsWith('.sock'))
        .sort()
        .toReversed()
        .map((name) => path.join(dir, name))
      results.push(...matched)
    } catch {
      // Directory may not exist yet.
    }
  }
  return results
}

export async function callChromeBridgeHost<T>(
  socketDirs: string[],
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 3_000
): Promise<{ result: T; socketPath: string }> {
  const candidates = await listActiveSocketPaths(socketDirs)
  if (candidates.length === 0) {
    throw new Error('No active Chrome Bridge host socket found.')
  }

  let lastError: Error | null = null
  for (const sockPath of candidates) {
    try {
      const result = await sendSingleFrame<T>(sockPath, method, params, timeoutMs)
      return { result, socketPath: sockPath }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }
  }
  throw lastError ?? new Error('Chrome Bridge host did not respond.')
}

function sendSingleFrame<T>(
  sockPath: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const socket = net.createConnection(sockPath)
    let buf = Buffer.alloc(0)
    let settled = false

    const finish = (settle: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      socket.destroy()
      settle()
    }

    const fail = (error: Error) => finish(() => reject(error))

    const timer = setTimeout(() => {
      fail(new Error(`Chrome Bridge RPC timeout: ${method}`))
    }, timeoutMs)

    socket.once('error', (err) => fail(err))
    socket.once('connect', () => {
      const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), 'utf8')
      const header = Buffer.allocUnsafe(4)
      header.writeUInt32LE(payload.length, 0)
      socket.write(Buffer.concat([header, payload]))
    })

    socket.on('data', (chunk) => {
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
        const parsed: RpcEnvelope<T> = JSON.parse(frame.toString('utf8'))
        if (parsed.error) {
          fail(new Error(parsed.error.message))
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

    socket.once('end', () => {
      fail(new Error('Chrome Bridge host closed connection before replying.'))
    })
  })
}
