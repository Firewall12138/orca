import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'

export type ConsoleEntry = {
  level: string
  text: string
  timestamp: number
}

export type NetworkEntry = {
  requestId: string
  url: string
  method: string
  status?: number
  resourceType?: string
}

export class CdpEventBuffers {
  private readonly consoleBuffers = new Map<number, ConsoleEntry[]>()
  private readonly networkBuffers = new Map<number, NetworkEntry[]>()

  getConsoleLogs(tabId: number, limit = 100): ConsoleEntry[] {
    return (this.consoleBuffers.get(tabId) ?? []).slice(-limit)
  }

  getNetworkRequests(tabId: number, limit = 100): NetworkEntry[] {
    return (this.networkBuffers.get(tabId) ?? []).slice(-limit)
  }

  recordEvent(
    tabId: number,
    method: string,
    params: Record<string, unknown>,
    onJsDialog: (tabId: number) => void
  ): void {
    if (method === 'Page.javascriptDialogOpening') {
      onJsDialog(tabId)
      return
    }
    if (method === 'Runtime.consoleAPICalled') {
      const args = Array.isArray(params.args) ? params.args.map(bridgeRecord) : []
      const text = args.map((a) => String(a.value ?? a.description ?? '')).join(' ')
      const list = this.consoleBuffers.get(tabId) ?? []
      list.push({ level: String(params.type ?? 'log'), text, timestamp: Date.now() })
      if (list.length > 500) {
        list.shift()
      }
      this.consoleBuffers.set(tabId, list)
      return
    }
    if (method === 'Network.requestWillBeSent') {
      const req = bridgeRecord(params.request)
      const list = this.networkBuffers.get(tabId) ?? []
      list.push({
        requestId: String(params.requestId ?? ''),
        url: String(req.url ?? ''),
        method: String(req.method ?? 'GET'),
        resourceType: String(params.type ?? '').toLowerCase()
      })
      if (list.length > 500) {
        list.shift()
      }
      this.networkBuffers.set(tabId, list)
      return
    }
    if (method === 'Network.responseReceived') {
      const reqId = String(params.requestId ?? '')
      const response = bridgeRecord(params.response)
      const entry = this.networkBuffers.get(tabId)?.find((item) => item.requestId === reqId)
      if (entry) {
        entry.status = typeof response.status === 'number' ? response.status : undefined
      }
    }
  }
}
