import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import crypto from 'node:crypto'
import readline from 'node:readline'
import util from 'node:util'
import vm from 'node:vm'
import { createBrowserSdk, type ReplEmission } from './tab-sdk'
import { BridgeUdsClient } from './uds-client'

const SERVER_INFO = { name: 'orca-chrome-bridge', version: '0.2.0' }

const TOOLS = [
  {
    name: 'browser_exec',
    description:
      'Execute async JavaScript in a persistent Node VM connected to your real Chrome via Orca Chrome Bridge. Variables (`browser`, `tab`, etc.) persist across calls. Prefer batching multiple steps + `await tab.ax.write()` in one call. Includes `tab.page.readArticle()`, AI-native API flow recording (`tab.flow.start/dump/waitForRequest/stop/saveHar/distillScript`), and reusable distilled script registry (`browser.flows.list/search/get/analyzeHar/distillFromHar`).',
    inputSchema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description:
            'Async JS snippet. Preloaded globals: `browser` (listTabs, open, claim, claimOrOpen, tab, flows, sleep), `print(...)`. Flow capture example: `await tab.flow.start({ name: "orders" }); /* act */ const summary = await tab.flow.dump({ format: "summary" }); await tab.flow.distillScript({ name: "fetch-orders", urlIncludes: "/api/orders" });`'
        },
        timeoutMs: { type: 'number', description: 'Execution timeout in ms (default 30000).' }
      },
      required: ['code']
    }
  },
  {
    name: 'browser_tabs',
    description:
      'List open Chrome tabs, claim an existing tab into an Orca tab group, open a new background tab, detach debugger, or stop all active tabs.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'claim', 'open', 'detach', 'stop_all'] },
        tabId: { type: 'number' },
        url: { type: 'string' },
        active: { type: 'boolean' }
      },
      required: ['action']
    }
  },
  {
    name: 'browser_handoff',
    description:
      'Mark the tab group red and ask the user to manually handle login, 2FA, CAPTCHA, or a sensitive confirmation. Set wait=true to pause until the user clicks Resume in Orca.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        reason: { type: 'string' },
        wait: { type: 'boolean' },
        timeoutMs: { type: 'number' }
      },
      required: ['tabId', 'reason']
    }
  },
  {
    name: 'browser_reset',
    description: 'Reset persistent REPL variables and detach debugger from managed tabs.',
    inputSchema: {
      type: 'object',
      properties: {
        stopAll: { type: 'boolean' }
      }
    }
  }
]

const sessionId = crypto.randomUUID().slice(0, 8)
const client = new BridgeUdsClient()
let emissions: ReplEmission[] = []
let activeAbort: AbortController | null = null

client.onEvent((event) => {
  if (event.type === 'user_interrupt' && activeAbort) {
    activeAbort.abort(new Error('Interrupted by user takeover / Stop All'))
    client.abortAllPending('Interrupted by user takeover / Stop All')
  }
})

function buildVmContext(): vm.Context {
  const sdk = createBrowserSdk(
    client,
    sessionId,
    (item) => emissions.push(item),
    () => activeAbort?.signal
  )
  return vm.createContext({
    browser: sdk,
    print: (...args: unknown[]) => {
      emissions.push({
        type: 'text',
        text: args.map((a) => (typeof a === 'string' ? a : util.inspect(a, { depth: 4 }))).join(' ')
      })
    },
    console: {
      log: (...args: unknown[]) => {
        emissions.push({
          type: 'text',
          text: args
            .map((a) => (typeof a === 'string' ? a : util.inspect(a, { depth: 4 })))
            .join(' ')
        })
      },
      error: (...args: unknown[]) => {
        emissions.push({
          type: 'text',
          text: `[stderr] ${args.map((a) => String(a)).join(' ')}`
        })
      }
    },
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    Buffer
  })
}

let replContext = buildVmContext()

async function runTool(name: string, args: Record<string, unknown>) {
  await client.connect(undefined, 'agent').catch(() => {})

  if (name === 'browser_exec') {
    emissions = []
    const code = String(args.code ?? '')
    const timeoutMs = Math.min(180_000, Math.max(1_000, Number(args.timeoutMs ?? 30_000)))
    const wrapped = `(async () => {\n${code}\n})()`
    const script = new vm.Script(wrapped, { filename: 'orca-browser-repl.js' })
    const controller = new AbortController()
    activeAbort = controller

    try {
      // Sync CPU timeout guards against accidental infinite loops freezing the MCP process.
      const resultPromise = Promise.resolve(script.runInContext(replContext, { timeout: 5_000 }))
      const value = await Promise.race([
        resultPromise,
        new Promise((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`browser_exec timed out after ${timeoutMs}ms`)),
            timeoutMs
          )
          controller.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(new Error('Execution aborted by user (Take over / Stop all).'))
            },
            { once: true }
          )
        })
      ])

      const content: Record<string, unknown>[] = []
      for (const item of emissions) {
        if (item.type === 'text') {
          content.push({ type: 'text', text: item.text })
        } else {
          content.push({ type: 'image', data: item.data, mimeType: item.mimeType })
        }
      }
      if (value !== undefined) {
        content.push({
          type: 'text',
          text: typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        })
      }
      if (content.length === 0) {
        content.push({ type: 'text', text: 'ok' })
      }
      return { content }
    } finally {
      if (activeAbort === controller) {
        activeAbort = null
      }
    }
  }

  if (name === 'browser_tabs') {
    const action = String(args.action ?? 'list')
    if (action === 'list') {
      const res = await client.call('tabs.list', {}, 30_000, 'agent')
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
    }
    if (action === 'claim') {
      const res = await client.call(
        'tabs.claim',
        { tabId: Number(args.tabId), sessionId },
        30_000,
        'agent'
      )
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
    }
    if (action === 'open') {
      const res = await client.call(
        'tabs.open',
        { url: String(args.url ?? 'about:blank'), active: args.active === true, sessionId },
        30_000,
        'agent'
      )
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
    }
    if (action === 'detach') {
      const res = await client.call('tabs.detach', { tabId: Number(args.tabId) }, 30_000, 'agent')
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
    }
    const res = await client.call('tabs.stopAll', {}, 30_000, 'agent')
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] }
  }

  if (name === 'browser_handoff') {
    const tabId = Number(args.tabId)
    const reason = String(args.reason ?? 'Manual action required')
    await client.call('tabs.focus', { tabId }, 10_000, 'agent')
    await client.call('session.state', { sessionId, state: 'waiting' }, 10_000, 'agent')
    if (args.wait === true) {
      const waitMs = Math.min(600_000, Math.max(10_000, Number(args.timeoutMs ?? 300_000)))
      await client.call(
        'host.handoffWait',
        { tabId, reason, timeoutMs: waitMs },
        waitMs + 5_000,
        'agent'
      )
      await client.call('session.state', { sessionId, state: 'running' }, 10_000, 'agent')
      return {
        content: [{ type: 'text', text: `User completed handoff on tab ${tabId}; resuming.` }]
      }
    }
    return {
      content: [
        {
          type: 'text',
          text: `Tab ${tabId} focused and marked waiting for user handoff: ${reason}`
        }
      ]
    }
  }

  if (name === 'browser_reset') {
    replContext = buildVmContext()
    if (args.stopAll !== false) {
      await client.call('tabs.stopAll', {}).catch(() => {})
    }
    return { content: [{ type: 'text', text: 'REPL state reset.' }] }
  }

  throw new Error(`Unknown MCP tool: ${name}`)
}

function sendJson(msg: object): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) {
    return
  }
  void (async () => {
    let req: { id?: number | string; method?: string; params?: Record<string, unknown> }
    try {
      req = JSON.parse(trimmed)
    } catch {
      return
    }
    if (req.id === undefined) {
      return
    }
    try {
      if (req.method === 'initialize') {
        sendJson({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO
          }
        })
        return
      }
      if (req.method === 'tools/list') {
        sendJson({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } })
        return
      }
      if (req.method === 'tools/call') {
        const params = req.params ?? {}
        const result = await runTool(String(params.name ?? ''), bridgeRecord(params.arguments))
        sendJson({ jsonrpc: '2.0', id: req.id, result })
        return
      }
      sendJson({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` }
      })
    } catch (error) {
      sendJson({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }]
        }
      })
    }
  })()
})
