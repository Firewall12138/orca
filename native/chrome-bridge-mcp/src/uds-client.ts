import { isBridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export type RpcResponse<T = unknown> = {
  jsonrpc: '2.0'
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: T
  error?: { code: number; message: string }
}

export type BridgePushEvent = {
  type: string
  timestamp: number
  payload: Record<string, unknown>
}

export function resolveBridgeSocketDirs(): string[] {
  const user = process.env.USER || process.env.USERNAME || 'user'
  const suffix = `orca-chrome-bridge-${user}`
  if (process.platform === 'win32') {
    return [path.join(os.tmpdir(), suffix)]
  }
  const preferred = path.join('/tmp', suffix)
  const fallback = path.join(os.tmpdir(), suffix)
  return preferred === fallback ? [preferred] : [preferred, fallback]
}

export async function discoverBridgeSockets(): Promise<string[]> {
  const found: string[] = []
  for (const dir of resolveBridgeSocketDirs()) {
    try {
      const entries = await fs.readdir(dir)
      const sockets = entries
        .filter((name) => name.startsWith('host-') && name.endsWith('.sock'))
        .sort()
        .toReversed()
        .map((name) => path.join(dir, name))
      found.push(...sockets)
    } catch {
      // Directory may not exist yet.
    }
  }
  return found
}

export class BridgeUdsClient {
  private socket: net.Socket | null = null
  private buffer = Buffer.alloc(0)
  private seq = 0
  private readonly eventListeners = new Set<(event: BridgePushEvent) => void>()
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()

  onEvent(listener: (event: BridgePushEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  async connect(explicitPath?: string, subscribeRole?: 'agent' | 'ui'): Promise<string> {
    if (this.socket && !this.socket.destroyed) {
      return explicitPath ?? ''
    }
    const candidates = explicitPath ? [explicitPath] : await discoverBridgeSockets()
    if (candidates.length === 0) {
      throw new Error(
        'No active Orca Chrome Bridge host found. Ensure the Orca Chrome Bridge extension is loaded in Chrome.'
      )
    }

    let lastError: Error | null = null
    for (const sockPath of candidates) {
      try {
        await this.connectOne(sockPath)
        if (subscribeRole) {
          await this.call('host.subscribe', { role: subscribeRole }, 3_000).catch(() => {})
        }
        return sockPath
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
      }
    }
    throw lastError ?? new Error('Failed to connect to Orca Chrome Bridge host.')
  }

  private connectOne(sockPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(sockPath)
      const onError = (err: Error) => {
        sock.destroy()
        reject(err)
      }
      sock.once('error', onError)
      sock.once('connect', () => {
        sock.off('error', onError)
        this.socket = sock
        this.buffer = Buffer.alloc(0)
        sock.on('data', (chunk) => this.onData(chunk))
        sock.on('close', () => this.onClose('Bridge socket closed'))
        sock.on('error', (err) => this.onClose(err.message))
        resolve()
      })
    })
  }

  async call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
    subscribeRole?: 'agent' | 'ui'
  ): Promise<T> {
    if (!this.socket || this.socket.destroyed) {
      await this.connect(undefined, subscribeRole)
    }
    const id = ++this.seq
    const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf8')
    const header = Buffer.allocUnsafe(4)
    header.writeUInt32LE(payload.length, 0)

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Bridge RPC timeout on ${method}`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The host pairs each request ID with the result type of the invoked method.
          resolve(value as T)
        },
        reject,
        timer
      })
      this.socket!.write(Buffer.concat([header, payload]))
    })
  }

  abortAllPending(reason: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
      this.pending.delete(id)
    }
  }

  close(): void {
    this.socket?.destroy()
    this.socket = null
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.length >= 4) {
      const len = this.buffer.readUInt32LE(0)
      if (this.buffer.length < 4 + len) {
        return
      }
      const frame = this.buffer.subarray(4, 4 + len)
      this.buffer = this.buffer.subarray(4 + len)
      try {
        const msg: RpcResponse = JSON.parse(frame.toString('utf8'))
        const params = msg.params
        if (
          msg.method === 'bridge.event' &&
          params &&
          typeof params.type === 'string' &&
          typeof params.timestamp === 'number' &&
          isBridgeRecord(params.payload)
        ) {
          const event: BridgePushEvent = {
            type: params.type,
            timestamp: params.timestamp,
            payload: params.payload
          }
          for (const listener of this.eventListeners) {
            listener(event)
          }
          continue
        }
        if (msg.id === undefined) {
          continue
        }
        const id = Number(msg.id)
        const pending = this.pending.get(id)
        if (!pending) {
          continue
        }
        this.pending.delete(id)
        clearTimeout(pending.timer)
        if (msg.error) {
          pending.reject(new Error(msg.error.message))
        } else {
          pending.resolve(msg.result)
        }
      } catch {
        // Ignore malformed frames.
      }
    }
  }

  private onClose(reason: string): void {
    this.socket = null
    this.abortAllPending(reason)
  }
}
