import net from 'node:net'
import { BrowserWindow } from 'electron'
import type { ChromeBridgeEvent } from '../../../shared/browser/chrome-bridge/chrome-bridge-types'
import { isTrustedBrowserRenderer } from '../../ipc/browser/browser-renderer-trust'
import { resolveChromeBridgeSocketDirs } from './chrome-bridge-paths'
import { listActiveSocketPaths } from './chrome-bridge-uds-client'

const RECONNECT_DELAY_MS = 3_000

let activeSocket: net.Socket | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let started = false

function broadcastToRenderers(event: ChromeBridgeEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && isTrustedBrowserRenderer(win.webContents)) {
      win.webContents.send('chromeBridge:event', event)
    }
  }
}

function scheduleReconnect(): void {
  if (!started || reconnectTimer !== null) {
    return
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    void connectSubscriber()
  }, RECONNECT_DELAY_MS)
}

async function connectSubscriber(): Promise<void> {
  if (!started || (activeSocket && !activeSocket.destroyed)) {
    return
  }
  const candidates = await listActiveSocketPaths(resolveChromeBridgeSocketDirs())
  if (candidates.length === 0) {
    scheduleReconnect()
    return
  }

  for (const sockPath of candidates) {
    const ok = await trySubscribe(sockPath)
    if (ok) {
      return
    }
  }
  scheduleReconnect()
}

function trySubscribe(sockPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(sockPath)
    let buf = Buffer.alloc(0)
    let connected = false

    socket.once('error', () => {
      socket.destroy()
      if (!connected) {
        resolve(false)
      }
    })

    socket.once('connect', () => {
      connected = true
      activeSocket = socket
      const payload = Buffer.from(
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.subscribe', params: { role: 'ui' } }),
        'utf8'
      )
      const header = Buffer.allocUnsafe(4)
      header.writeUInt32LE(payload.length, 0)
      socket.write(Buffer.concat([header, payload]))
      broadcastToRenderers({
        type: 'connection_changed',
        timestamp: Date.now(),
        payload: { connected: true, socketPath: sockPath }
      })
      resolve(true)
    })

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0)
        if (buf.length < 4 + len) {
          return
        }
        const frame = buf.subarray(4, 4 + len)
        buf = buf.subarray(4 + len)
        try {
          const msg: {
            method?: string
            params?: ChromeBridgeEvent
          } = JSON.parse(frame.toString('utf8'))
          if (msg.method === 'bridge.event' && msg.params) {
            broadcastToRenderers(msg.params)
          }
        } catch {
          // Ignore malformed event frames.
        }
      }
    })

    socket.once('close', () => {
      if (activeSocket === socket) {
        activeSocket = null
        broadcastToRenderers({
          type: 'connection_changed',
          timestamp: Date.now(),
          payload: { connected: false }
        })
        scheduleReconnect()
      }
    })
  })
}

export function startChromeBridgeEventHub(): void {
  if (started || process.platform === 'win32') {
    return
  }
  started = true
  void connectSubscriber()
}

export function triggerChromeBridgeReconnect(): void {
  if (!started) {
    startChromeBridgeEventHub()
    return
  }
  if (!activeSocket || activeSocket.destroyed) {
    void connectSubscriber()
  }
}
