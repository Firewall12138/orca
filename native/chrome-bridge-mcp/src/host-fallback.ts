import {
  bridgeRecord,
  isBridgeRecord
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {
  AxDiffEngine,
  loadPolicy,
  sendNativeMessage,
  writeFramed,
  isRawAxNode
} from './host-fallback-engines'
import { rejectGuardedRequest } from './host-fallback-policy'

const axEngine = new AxDiffEngine()
const coordCache = new Map<
  number,
  { viewportWidth: number; viewportHeight: number; shotWidth: number; shotHeight: number }
>()

let policy = loadPolicy()
let bridgeSeq = 0
const pending = new Map<
  number,
  { resolve: (msg: Record<string, unknown>) => void; timer: ReturnType<typeof setTimeout> }
>()
const chunks = new Map<string, { received: number; parts: (string | null)[] }>()

function forwardToExtension(method: string, params: Record<string, unknown>) {
  const id = ++bridgeSeq
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Extension timed out on ${method}`))
    }, 60_000)
    pending.set(id, { resolve, timer })
    sendNativeMessage({ jsonrpc: '2.0', id, method, params })
  })
}

async function handleUdsRpc(req: {
  id: number | string
  method: string
  params?: Record<string, unknown>
}) {
  const p = req.params ?? {}
  if (req.method === 'host.ping') {
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: {
        ok: true,
        engine: 'node-fallback',
        version: '0.2.0',
        pid: process.pid,
        socketPath,
        pendingApprovals: [],
        pendingHandoffs: []
      }
    }
  }
  if (req.method === 'host.subscribe') {
    return { jsonrpc: '2.0', id: req.id, result: { subscribed: true } }
  }
  if (req.method === 'host.timeline') {
    return {
      jsonrpc: '2.0',
      id: req.id,
      result: { timeline: [], pendingApprovals: [], pendingHandoffs: [] }
    }
  }
  if (req.method === 'host.resolveApproval' || req.method === 'host.resolveHandoff') {
    return { jsonrpc: '2.0', id: req.id, result: { resolved: false } }
  }
  if (req.method === 'host.reloadPolicy') {
    policy = loadPolicy()
    await forwardToExtension('config.update', { ...policy }).catch(() => {})
    return { jsonrpc: '2.0', id: req.id, result: { reloaded: true } }
  }
  const refusal = await rejectGuardedRequest(policy, req.method, p, forwardToExtension)
  if (refusal) {
    return { jsonrpc: '2.0', id: req.id, error: refusal }
  }
  if (
    req.method === 'cua.input' &&
    typeof p.tabId === 'number' &&
    typeof p.x === 'number' &&
    typeof p.y === 'number'
  ) {
    const mapping = coordCache.get(p.tabId)
    if (mapping && mapping.shotWidth > 0 && mapping.shotHeight > 0) {
      p.x = Math.round((p.x * mapping.viewportWidth) / mapping.shotWidth)
      p.y = Math.round((p.y * mapping.viewportHeight) / mapping.shotHeight)
    }
  }

  try {
    const ext = await forwardToExtension(req.method, p)
    if (ext.error) {
      return { jsonrpc: '2.0', id: req.id, error: ext.error }
    }
    const result = isBridgeRecord(ext.result) ? ext.result : null
    if (req.method === 'ax.snapshot' && result) {
      const tid = Number(p.tabId ?? result.tabId ?? 0)
      const processed = axEngine.process(
        tid,
        String(result.title ?? ''),
        String(result.url ?? ''),
        Array.isArray(result.nodes) ? result.nodes.filter(isRawAxNode) : [],
        p.disableDiffing === true
      )
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          tabId: tid,
          title: result.title ?? '',
          url: result.url ?? '',
          lane: result.lane ?? 'light',
          ...processed
        }
      }
    }
    if (req.method === 'page.screenshot' && result && typeof result.data === 'string') {
      const tid = Number(p.tabId ?? result.tabId ?? 0)
      const vw = Number(result.viewportWidth ?? 0)
      const vh = Number(result.viewportHeight ?? 0)
      if (tid > 0 && vw > 0 && vh > 0) {
        coordCache.set(tid, {
          viewportWidth: vw,
          viewportHeight: vh,
          shotWidth: vw,
          shotHeight: vh
        })
      }
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          mimeType: 'image/jpeg',
          base64: result.data,
          viewportWidth: vw,
          viewportHeight: vh
        }
      }
    }
    return { jsonrpc: '2.0', id: req.id, result }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
    }
  }
}

const user = process.env.USER || process.env.USERNAME || 'user'
const socketDir =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), `orca-chrome-bridge-${user}`)
    : path.join('/tmp', `orca-chrome-bridge-${user}`)
fs.mkdirSync(socketDir, { recursive: true, mode: 0o700 })
for (const entry of fs.readdirSync(socketDir)) {
  const m = /^host-(\d+)\.sock$/.exec(entry)
  if (!m) {
    continue
  }
  const pid = Number(m[1])
  try {
    process.kill(pid, 0)
  } catch {
    fs.rmSync(path.join(socketDir, entry), { force: true })
  }
}

const socketPath = path.join(socketDir, `host-${process.pid}.sock`)
fs.rmSync(socketPath, { force: true })

const server = net.createServer((sock) => {
  let buf = Buffer.alloc(0)
  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0)
      if (buf.length < 4 + len) {
        return
      }
      const frame = buf.subarray(4, 4 + len)
      buf = buf.subarray(4 + len)
      void (async () => {
        try {
          const req = JSON.parse(frame.toString('utf8'))
          const resp = await handleUdsRpc(req)
          writeFramed(sock, Buffer.from(JSON.stringify(resp), 'utf8'))
        } catch {
          // Ignore invalid client frame.
        }
      })()
    }
  })
})

server.listen(socketPath, () => {
  try {
    fs.chmodSync(socketPath, 0o600)
  } catch {
    // Windows ignores chmod.
  }
})

let stdinBuf = Buffer.alloc(0)
process.stdin.on('data', (chunk: Buffer) => {
  stdinBuf = Buffer.concat([stdinBuf, chunk])
  while (stdinBuf.length >= 4) {
    const len = stdinBuf.readUInt32LE(0)
    if (stdinBuf.length < 4 + len) {
      return
    }
    const frame = stdinBuf.subarray(4, 4 + len)
    stdinBuf = stdinBuf.subarray(4 + len)
    try {
      let msg = bridgeRecord(JSON.parse(frame.toString('utf8')))
      if (msg.__orca_chunk__) {
        const c = bridgeRecord(msg.__orca_chunk__)
        if (
          typeof c.id !== 'string' ||
          typeof c.data !== 'string' ||
          typeof c.index !== 'number' ||
          !Number.isInteger(c.index) ||
          c.index < 0 ||
          typeof c.total !== 'number' ||
          !Number.isInteger(c.total) ||
          c.total > 256 ||
          c.index >= c.total
        ) {
          continue
        }
        let entry = chunks.get(c.id)
        if (!entry) {
          entry = { received: 0, parts: Array<string | null>(c.total).fill(null) }
          chunks.set(c.id, entry)
        }
        if (entry.parts[c.index] === null) {
          entry.received += 1
        }
        entry.parts[c.index] = c.data
        if (entry.received < c.total) {
          continue
        }
        chunks.delete(c.id)
        msg = JSON.parse(Buffer.from(entry.parts.join(''), 'base64').toString('utf8'))
      }
      if (typeof msg.id === 'number') {
        const hit = pending.get(msg.id)
        if (hit) {
          pending.delete(msg.id)
          clearTimeout(hit.timer)
          hit.resolve(msg)
        }
      } else if (msg.method === 'tab.closed') {
        const tid = Number(bridgeRecord(msg.params).tabId ?? 0)
        if (tid > 0) {
          axEngine.invalidate(tid)
          coordCache.delete(tid)
        }
      }
    } catch {
      // Ignore malformed native message.
    }
  }
})

process.stdin.on('end', () => {
  server.close()
  fs.rmSync(socketPath, { force: true })
  process.exit(0)
})
