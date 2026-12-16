import {
  findHeaderValue,
  isHttpUrl,
  isStaticFlowResource,
  normalizeHeadersRecord,
  STATIC_RESOURCE_TYPES,
  type FlowRecordedEntry,
  type FlowSessionMeta
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-core'
import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'

const MAX_ENTRIES_PER_TAB = 1000

export type FlowHop = {
  entry?: FlowRecordedEntry
  excluded: boolean
  startMonotonic: number
  expectsExtra: boolean
  reqExtraApplied: boolean
  resExtraApplied: boolean
}

export type FlowChain = {
  hops: FlowHop[]
  requestExtras: Record<string, unknown>[]
  responseExtras: Record<string, unknown>[]
}

export type TabFlowState = {
  recording: boolean
  session: FlowSessionMeta
  captureBodies: boolean
  maxBodyBytes: number
  urlFilterRe: RegExp | null
  entries: FlowRecordedEntry[]
  chains: Map<string, FlowChain>
}

export type SendTargetCmd = <T = Record<string, unknown>>(
  source: chrome.debugger.Debuggee,
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number
) => Promise<T>

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function applyResponse(entry: FlowRecordedEntry, res: Record<string, unknown>): void {
  const resHeaders = normalizeHeadersRecord(res.headers)
  entry.response.status = typeof res.status === 'number' ? res.status : entry.response.status
  entry.response.statusText = String(res.statusText ?? '')
  entry.response.mimeType = String(res.mimeType ?? '')
  entry.response.headers = resHeaders
  entry.response.redirectUrl = findHeaderValue(resHeaders, 'location')
  if (res.fromDiskCache) {
    entry.fromCache = true
  }
}

function applyExtras(chain: FlowChain): void {
  for (let i = 0; i < chain.requestExtras.length && i < chain.hops.length; i += 1) {
    const hop = chain.hops[i]
    if (!hop || hop.reqExtraApplied || !hop.entry) {
      continue
    }
    const merged = normalizeHeadersRecord(chain.requestExtras[i]?.headers)
    if (merged.length > 0) {
      hop.entry.request.headers = merged
      if (hop.entry.request.postData !== undefined) {
        hop.entry.request.postDataMimeType = findHeaderValue(merged, 'content-type')
      }
    }
    hop.reqExtraApplied = true
  }
  const expecting = chain.hops.filter((h) => h.expectsExtra)
  for (let i = 0; i < chain.responseExtras.length && i < expecting.length; i += 1) {
    const hop = expecting[i]
    if (!hop || hop.resExtraApplied || !hop.entry) {
      continue
    }
    const merged = normalizeHeadersRecord(chain.responseExtras[i]?.headers)
    if (merged.length > 0) {
      hop.entry.response.headers = merged
      hop.entry.response.redirectUrl = findHeaderValue(merged, 'location')
    }
    hop.resExtraApplied = true
  }
}

function excludeHop(state: TabFlowState, hop: FlowHop): void {
  if (hop.excluded) {
    return
  }
  hop.excluded = true
  state.session.filteredCount += 1
  if (hop.entry) {
    const idx = state.entries.indexOf(hop.entry)
    if (idx !== -1) {
      state.entries.splice(idx, 1)
    }
    state.session.capturedCount = state.entries.length
  }
}

function onRequestWillBeSent(
  state: TabFlowState,
  chain: FlowChain,
  source: chrome.debugger.Debuggee,
  targetKey: string,
  params: Record<string, unknown>,
  ts: number,
  sendCmd: SendTargetCmd
): void {
  const prevHop = chain.hops.at(-1)
  if (params.redirectResponse && prevHop?.entry) {
    applyResponse(prevHop.entry, bridgeRecord(params.redirectResponse))
    prevHop.expectsExtra = Boolean(params.redirectHasExtraInfo)
    prevHop.entry.durationMs = Math.max(0, Math.round((ts - prevHop.startMonotonic) * 1000))
    prevHop.entry.state = 'complete'
    prevHop.entry.redirectHop = true
    prevHop.entry.response.bodyUnavailable = 'redirect_response_body_unavailable'
    if (
      isStaticFlowResource(
        prevHop.entry.resourceType,
        prevHop.entry.request.url,
        prevHop.entry.response.mimeType
      )
    ) {
      excludeHop(state, prevHop)
    }
  }
  const req = bridgeRecord(params.request)
  const url = String(req.url ?? '')
  const resourceType = String(params.type ?? 'Other')
  const hop: FlowHop = {
    excluded: false,
    startMonotonic: ts,
    expectsExtra: false,
    reqExtraApplied: false,
    resExtraApplied: false
  }
  chain.hops.push(hop)
  if (
    !isHttpUrl(url) ||
    STATIC_RESOURCE_TYPES.has(resourceType) ||
    isStaticFlowResource(resourceType, url) ||
    (state.urlFilterRe && !state.urlFilterRe.test(url))
  ) {
    hop.excluded = true
    state.session.filteredCount += 1
    applyExtras(chain)
    return
  }
  const reqHeaders = normalizeHeadersRecord(req.headers)
  let queryString: { name: string; value: string }[] = []
  try {
    queryString = [...new URL(url).searchParams.entries()].map(([name, value]) => ({ name, value }))
  } catch {
    queryString = []
  }
  const postData = typeof req.postData === 'string' ? req.postData : undefined
  const entry: FlowRecordedEntry = {
    id: `${params.requestId}-${chain.hops.length}`,
    requestId: String(params.requestId ?? ''),
    target: targetKey,
    resourceType,
    documentUrl: String(params.documentURL ?? state.session.url),
    startedDateTime: new Date(
      (typeof params.wallTime === 'number' ? params.wallTime : Date.now() / 1000) * 1000
    ).toISOString(),
    durationMs: 0,
    state: 'pending',
    request: {
      method: String(req.method ?? 'GET').toUpperCase(),
      url,
      headers: reqHeaders,
      queryString,
      ...(postData !== undefined
        ? {
            postData: postData.slice(0, state.maxBodyBytes),
            postDataMimeType: findHeaderValue(reqHeaders, 'content-type'),
            bodySize: byteLength(postData)
          }
        : { bodySize: 0 })
    },
    response: { status: 0, statusText: '', mimeType: '', headers: [], redirectUrl: '', bodySize: 0 }
  }
  hop.entry = entry
  state.entries.push(entry)
  if (state.entries.length > MAX_ENTRIES_PER_TAB) {
    state.entries.shift()
  }
  state.session.capturedCount = state.entries.length
  if (state.captureBodies && req.hasPostData === true && postData === undefined) {
    void sendCmd<{ postData?: string }>(
      source,
      'Network.getRequestPostData',
      { requestId: params.requestId },
      3_000
    )
      .then((res) => {
        if (typeof res.postData === 'string') {
          entry.request.postData = res.postData.slice(0, state.maxBodyBytes)
          entry.request.postDataMimeType = findHeaderValue(entry.request.headers, 'content-type')
          entry.request.bodySize = byteLength(res.postData)
        }
      })
      .catch((error) => {
        entry.request.bodyUnavailable = error instanceof Error ? error.message : String(error)
      })
  }
  applyExtras(chain)
}

export function handleFlowNetworkEvent(
  state: TabFlowState,
  source: chrome.debugger.Debuggee,
  method: string,
  params: Record<string, unknown>,
  sendCmd: SendTargetCmd
): void {
  if (typeof params.requestId !== 'string') {
    return
  }
  const targetKey = source.sessionId || 'main'
  const chainKey = `${targetKey}:${params.requestId}`
  let chain = state.chains.get(chainKey)
  if (!chain) {
    chain = { hops: [], requestExtras: [], responseExtras: [] }
    state.chains.set(chainKey, chain)
  }
  const ts = typeof params.timestamp === 'number' ? params.timestamp : Date.now() / 1000
  if (method === 'Network.requestWillBeSent') {
    onRequestWillBeSent(state, chain, source, targetKey, params, ts, sendCmd)
    return
  }
  if (method === 'Network.requestWillBeSentExtraInfo') {
    chain.requestExtras.push(params)
    applyExtras(chain)
    return
  }
  if (method === 'Network.responseReceivedExtraInfo') {
    chain.responseExtras.push(params)
    applyExtras(chain)
    return
  }
  const hop = chain.hops.at(-1)
  if (!hop?.entry || hop.excluded) {
    return
  }
  const entry = hop.entry
  if (method === 'Network.responseReceived') {
    applyResponse(entry, bridgeRecord(params.response))
    hop.expectsExtra = Boolean(params.hasExtraInfo)
    if (isStaticFlowResource(entry.resourceType, entry.request.url, entry.response.mimeType)) {
      excludeHop(state, hop)
    }
    applyExtras(chain)
  } else if (method === 'Network.dataReceived') {
    entry.response.bodySize += typeof params.dataLength === 'number' ? params.dataLength : 0
  } else if (method === 'Network.requestServedFromCache') {
    entry.fromCache = true
  } else if (method === 'Network.loadingFinished') {
    entry.durationMs = Math.max(0, Math.round((ts - hop.startMonotonic) * 1000))
    entry.state = 'complete'
    if (state.captureBodies) {
      void sendCmd<{ body?: string; base64Encoded?: boolean }>(
        source,
        'Network.getResponseBody',
        { requestId: params.requestId },
        4_000
      )
        .then((body) => {
          const text = typeof body.body === 'string' ? body.body : ''
          const size = byteLength(text)
          entry.response.bodyText =
            size > state.maxBodyBytes ? text.slice(0, state.maxBodyBytes) : text
          if (size > state.maxBodyBytes) {
            entry.response.bodyTruncated = true
          }
          if (body.base64Encoded) {
            entry.response.bodyEncoding = 'base64'
          }
          if (entry.response.bodySize <= 0) {
            entry.response.bodySize = size
          }
        })
        .catch((error) => {
          entry.response.bodyUnavailable = error instanceof Error ? error.message : String(error)
        })
    }
  } else if (method === 'Network.loadingFailed') {
    entry.durationMs = Math.max(0, Math.round((ts - hop.startMonotonic) * 1000))
    entry.state = 'incomplete'
    entry.error = String(params.errorText ?? 'request_failed')
    entry.canceled = Boolean(params.canceled)
    entry.response.bodyUnavailable = entry.error
  }
}
