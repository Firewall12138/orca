import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'

export const NATIVE_HOST_NAME = 'com.orca.chrome_bridge'
const MAX_NATIVE_BYTES = 860 * 1024

export type RpcRequestMessage = {
  jsonrpc: '2.0'
  id: number | string
  method: string
  params?: Record<string, unknown>
}

export type RpcResponseMessage = {
  jsonrpc: '2.0'
  id: number | string
  result?: unknown
  error?: { code: number; message: string }
}

type NativePort = {
  postMessage(message: object): void
  onMessage: { addListener(listener: (message: unknown) => void): void }
  onDisconnect: { addListener(listener: () => void): void }
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

function decodeBase64(b64: string): string {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

export class NativeTransport {
  private port: NativePort | null = null
  private connected = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private chunkSeq = 0
  private readonly chunks = new Map<string, { received: number; parts: (string | null)[] }>()

  constructor(private readonly onRequest: (req: RpcRequestMessage) => Promise<unknown>) {}

  isConnected(): boolean {
    return this.connected && this.port !== null
  }

  connect(): void {
    if (this.port) {
      return
    }
    try {
      const port: NativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME)
      this.port = port
      this.connected = true
      port.onMessage.addListener((raw) => {
        void this.handleRawMessage(raw)
      })
      port.onDisconnect.addListener(() => {
        if (this.port !== port) {
          return
        }
        this.port = null
        this.connected = false
        this.chunks.clear()
        this.scheduleReconnect()
      })
    } catch {
      this.port = null
      this.connected = false
      this.scheduleReconnect()
    }
  }

  ensureConnected(): void {
    if (!this.port) {
      this.connect()
    }
  }

  sendNotification(method: string, params: Record<string, unknown>): void {
    this.postFrame({ jsonrpc: '2.0', method, params })
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, 3_000)
  }

  private async handleRawMessage(raw: unknown): Promise<void> {
    const msg = bridgeRecord(this.reassemble(raw))
    if (
      (typeof msg.id !== 'number' && typeof msg.id !== 'string') ||
      typeof msg.method !== 'string'
    ) {
      return
    }
    try {
      const result = await this.onRequest({
        jsonrpc: '2.0',
        id: msg.id,
        method: msg.method,
        params: bridgeRecord(msg.params)
      })
      this.postFrame({ jsonrpc: '2.0', id: msg.id, result } satisfies RpcResponseMessage)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.postFrame({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message }
      } satisfies RpcResponseMessage)
    }
  }

  private reassemble(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object' || !('__orca_chunk__' in raw)) {
      return raw
    }
    const chunk = bridgeRecord(raw.__orca_chunk__)
    if (
      typeof chunk.id !== 'string' ||
      typeof chunk.data !== 'string' ||
      typeof chunk.index !== 'number' ||
      !Number.isInteger(chunk.index) ||
      chunk.index < 0 ||
      typeof chunk.total !== 'number' ||
      !Number.isInteger(chunk.total) ||
      chunk.total > 256 ||
      chunk.index >= chunk.total
    ) {
      return null
    }
    let entry = this.chunks.get(chunk.id)
    if (!entry) {
      entry = { received: 0, parts: Array<string | null>(chunk.total).fill(null) }
      this.chunks.set(chunk.id, entry)
    }
    if (entry.parts[chunk.index] === null) {
      entry.received += 1
    }
    entry.parts[chunk.index] = chunk.data
    if (entry.received < chunk.total) {
      return null
    }
    this.chunks.delete(chunk.id)
    const jsonText = decodeBase64(entry.parts.join(''))
    return JSON.parse(jsonText)
  }

  private postFrame(message: object): void {
    if (!this.port) {
      return
    }
    const text = JSON.stringify(message)
    if (text.length <= MAX_NATIVE_BYTES) {
      this.port.postMessage(message)
      return
    }
    const b64 = encodeBase64(text)
    const sliceLen = MAX_NATIVE_BYTES - 256
    const total = Math.ceil(b64.length / sliceLen)
    const id = `e-${++this.chunkSeq}`
    for (let index = 0; index < total; index++) {
      this.port.postMessage({
        __orca_chunk__: {
          id,
          index,
          total,
          data: b64.slice(index * sliceLen, (index + 1) * sliceLen)
        }
      })
    }
  }
}
