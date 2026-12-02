import { isBridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type PolicyAction = 'allow' | 'confirm_write' | 'deny'

export type PolicyConfig = {
  idleDetachMs: number
  showVirtualCursor: boolean
  preferLightLane: boolean
  defaultAction: PolicyAction
  rules: { pattern: string; action: PolicyAction }[]
}

export type RawAxNode = {
  refId: string
  role: string
  name?: string
  value?: string
  depth?: number
  focused?: boolean
  disabled?: boolean
  checked?: boolean
}

export function isRawAxNode(value: unknown): value is RawAxNode {
  return isBridgeRecord(value) && typeof value.refId === 'string' && typeof value.role === 'string'
}

export function getPolicyPath(): string {
  return (
    process.env.ORCA_CHROME_BRIDGE_POLICY_PATH ||
    path.join(os.homedir(), '.config', 'orca-chrome-bridge', 'policy.json')
  )
}

export function loadPolicy(): PolicyConfig {
  try {
    const parsed: PolicyConfig = JSON.parse(fs.readFileSync(getPolicyPath(), 'utf8'))
    return parsed
  } catch {
    return {
      idleDetachMs: 20_000,
      showVirtualCursor: true,
      preferLightLane: true,
      defaultAction: 'allow',
      rules: [
        { pattern: 'localhost', action: 'allow' },
        { pattern: '127.0.0.1', action: 'allow' }
      ]
    }
  }
}

export function evaluatePolicy(policy: PolicyConfig, url: string, mutating: boolean): PolicyAction {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return 'deny'
  }
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return 'allow'
  }
  let matched: PolicyAction | null = null
  for (const rule of policy.rules ?? []) {
    const pat = rule.pattern.trim().toLowerCase()
    const hit = pat.startsWith('*.')
      ? host === pat.slice(2) || host.endsWith(pat.slice(1))
      : host === pat
    if (hit) {
      if (rule.action === 'deny') {
        return 'deny'
      }
      matched = rule.action
    }
  }
  const effective = matched ?? policy.defaultAction ?? 'allow'
  if (effective === 'confirm_write' && !mutating) {
    return 'allow'
  }
  return effective
}

function formatAxNode(node: RawAxNode): string {
  const indent = '  '.repeat(Math.min(node.depth ?? 0, 10))
  let line = `${indent}[${node.refId}] ${node.role}`
  if (node.name) {
    line += ` "${node.name.replace(/\s+/g, ' ').slice(0, 160)}"`
  }
  if (node.value) {
    line += ` value="${String(node.value).replace(/\s+/g, ' ').slice(0, 160)}"`
  }
  if (node.focused) {
    line += ' [focused]'
  }
  if (node.disabled) {
    line += ' [disabled]'
  }
  if (node.checked === true) {
    line += ' [checked]'
  } else if (node.checked === false) {
    line += ' [unchecked]'
  }
  return line
}

export class AxDiffEngine {
  private readonly cache = new Map<
    number,
    { url: string; lines: Map<string, string>; order: string[] }
  >()

  invalidate(tabId: number): void {
    this.cache.delete(tabId)
  }

  process(tabId: number, title: string, url: string, nodes: RawAxNode[], disableDiffing: boolean) {
    const lines = new Map<string, string>()
    const order: string[] = []
    const fullLines = [`Page: ${title.slice(0, 120)} (${url})`]
    for (const node of nodes) {
      const formatted = formatAxNode(node)
      order.push(node.refId)
      lines.set(node.refId, formatted)
      fullLines.push(formatted)
    }
    const prev = this.cache.get(tabId)
    this.cache.set(tabId, { url, lines, order })

    if (!disableDiffing && prev && prev.url === url) {
      const currSet = new Set(order)
      const changed: string[] = []
      const removed: string[] = []
      for (const refId of order) {
        const curr = lines.get(refId)!
        const old = prev.lines.get(refId)
        if (old === undefined) {
          changed.push(`+ ${curr}`)
        } else if (old !== curr) {
          changed.push(`~ ${curr}`)
        }
      }
      for (const oldRef of prev.order) {
        if (!currSet.has(oldRef)) {
          removed.push(oldRef)
        }
      }
      const total = changed.length + removed.length
      if (total === 0 || total / Math.max(order.length, 1) <= 0.55) {
        const out = [`Page (diff): ${title.slice(0, 120)} (${url})`]
        if (total === 0) {
          out.push('No change in accessibility tree.')
        } else {
          if (removed.length > 0) {
            out.push(`- removed: ${removed.join(', ')}`)
          }
          out.push(...changed)
        }
        return {
          text: out.join('\n'),
          isDiff: true,
          nodeCount: order.length,
          changedCount: changed.length,
          removedCount: removed.length
        }
      }
    }
    return {
      text: fullLines.join('\n'),
      isDiff: false,
      nodeCount: order.length,
      changedCount: order.length,
      removedCount: 0
    }
  }
}

export function writeFramed(stream: NodeJS.WritableStream, payload: Buffer): void {
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32LE(payload.length, 0)
  stream.write(Buffer.concat([header, payload]))
}

let chunkSeq = 0
const MAX_NATIVE_BYTES = 900 * 1024

export function sendNativeMessage(msg: object): void {
  const raw = Buffer.from(JSON.stringify(msg), 'utf8')
  if (raw.length <= MAX_NATIVE_BYTES) {
    writeFramed(process.stdout, raw)
    return
  }
  const b64 = raw.toString('base64')
  const sliceLen = MAX_NATIVE_BYTES - 256
  const total = Math.ceil(b64.length / sliceLen)
  const id = `nh-${++chunkSeq}`
  for (let index = 0; index < total; index++) {
    const part = Buffer.from(
      JSON.stringify({
        __orca_chunk__: {
          id,
          index,
          total,
          data: b64.slice(index * sliceLen, (index + 1) * sliceLen)
        }
      }),
      'utf8'
    )
    writeFramed(process.stdout, part)
  }
}
