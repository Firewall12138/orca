import {
  SENSITIVE_QUERY_RE,
  extractAuthSignals,
  sanitizeFlowHeaders,
  sanitizeFlowUrl,
  type FlowEndpointSummary,
  type FlowRecordedEntry,
  type FlowSessionMeta
} from './chrome-bridge-flow-core'

export function normalizeEndpointPattern(rawUrl: string): { origin: string; pathPattern: string } {
  try {
    const parsed = new URL(rawUrl)
    const segments = parsed.pathname.split('/').map((seg) => {
      if (!seg) {
        return seg
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) {
        return ':uuid'
      }
      if (/^\d{4,}$/.test(seg)) {
        return ':id'
      }
      if (/^[0-9a-f]{16,}$/i.test(seg)) {
        return ':hash'
      }
      return seg
    })
    return { origin: parsed.origin, pathPattern: segments.join('/') || '/' }
  } catch {
    return { origin: '', pathPattern: rawUrl }
  }
}

export function inferJsonShape(rawText: string | undefined, maxDepth = 3): unknown {
  if (!rawText) {
    return undefined
  }
  const trimmed = rawText.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    const walk = (value: unknown, depth: number): unknown => {
      if (value === null) {
        return 'null'
      }
      if (Array.isArray(value)) {
        if (value.length === 0) {
          return 'array<empty>'
        }
        return depth <= 0 ? `array(${value.length})` : [walk(value[0], depth - 1)]
      }
      if (typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
        if (depth <= 0) {
          return `object(${entries.length} keys)`
        }
        const out: Record<string, unknown> = {}
        for (const [k, v] of entries.slice(0, 24)) {
          out[k] = SENSITIVE_QUERY_RE.test(k) ? '<redacted>' : walk(v, depth - 1)
        }
        if (entries.length > 24) {
          out['...'] = `+${entries.length - 24} keys`
        }
        return out
      }
      return typeof value
    }
    return walk(parsed, maxDepth)
  } catch {
    return undefined
  }
}

export function truncateFlowPreview(
  text: string | undefined,
  maxChars: number
): string | undefined {
  if (!text) {
    return undefined
  }
  return text.length <= maxChars
    ? text
    : `${text.slice(0, maxChars)}...(truncated ${text.length} chars)`
}

export function sanitizeFlowEntryForDump(
  entry: FlowRecordedEntry,
  options?: {
    includeHeaders?: boolean
    includeBodies?: boolean
    maxBodyChars?: number
    sanitize?: boolean
  }
): FlowRecordedEntry {
  const sanitize = options?.sanitize !== false
  const includeHeaders = options?.includeHeaders !== false
  const includeBodies = options?.includeBodies !== false
  const maxBodyChars = options?.maxBodyChars ?? 2_000
  return {
    ...entry,
    request: {
      ...entry.request,
      url: sanitizeFlowUrl(entry.request.url, sanitize),
      headers: includeHeaders ? sanitizeFlowHeaders(entry.request.headers, sanitize) : [],
      queryString: entry.request.queryString.map((q) => ({
        name: q.name,
        value: sanitize && SENSITIVE_QUERY_RE.test(q.name) ? '<REDACTED>' : q.value
      })),
      postData: includeBodies
        ? truncateFlowPreview(entry.request.postData, maxBodyChars)
        : undefined
    },
    response: {
      ...entry.response,
      headers: includeHeaders ? sanitizeFlowHeaders(entry.response.headers, sanitize) : [],
      bodyText: includeBodies
        ? truncateFlowPreview(entry.response.bodyText, maxBodyChars)
        : undefined
    }
  }
}

export function summarizeFlowEntries(
  entries: readonly FlowRecordedEntry[],
  options?: { maxBodyChars?: number; sanitize?: boolean }
): FlowEndpointSummary[] {
  const sanitize = options?.sanitize !== false
  const maxBodyChars = options?.maxBodyChars ?? 600
  const grouped = new Map<
    string,
    {
      method: string
      origin: string
      pathPattern: string
      sampleUrl: string
      count: number
      statuses: Set<number>
      totalMs: number
      queryParams: Set<string>
      authSignals: Set<string>
      requestMimeType: string
      responseMimeType: string
      requestShape?: unknown
      responseShape?: unknown
      sampleRequestBody?: string
      sampleResponseBody?: string
    }
  >()

  for (const entry of entries) {
    const { origin, pathPattern } = normalizeEndpointPattern(entry.request.url)
    const key = `${entry.request.method.toUpperCase()} ${origin}${pathPattern}`
    let bucket = grouped.get(key)
    if (!bucket) {
      bucket = {
        method: entry.request.method.toUpperCase(),
        origin,
        pathPattern,
        sampleUrl: sanitizeFlowUrl(entry.request.url, sanitize),
        count: 0,
        statuses: new Set(),
        totalMs: 0,
        queryParams: new Set(),
        authSignals: new Set(),
        requestMimeType: entry.request.postDataMimeType ?? '',
        responseMimeType: entry.response.mimeType ?? ''
      }
      grouped.set(key, bucket)
    }
    bucket.count += 1
    if (entry.response.status > 0) {
      bucket.statuses.add(entry.response.status)
    }
    bucket.totalMs += Math.max(0, entry.durationMs || 0)
    for (const q of entry.request.queryString) {
      bucket.queryParams.add(q.name)
    }
    for (const sig of extractAuthSignals(entry.request.headers)) {
      bucket.authSignals.add(sig)
    }
    if (!bucket.requestShape && entry.request.postData) {
      bucket.requestShape = inferJsonShape(entry.request.postData)
      bucket.sampleRequestBody = truncateFlowPreview(entry.request.postData, maxBodyChars)
    }
    if (!bucket.responseShape && entry.response.bodyText && !entry.response.bodyEncoding) {
      bucket.responseShape = inferJsonShape(entry.response.bodyText)
      bucket.sampleResponseBody = truncateFlowPreview(entry.response.bodyText, maxBodyChars)
    }
  }

  return [...grouped.entries()].map(([key, bucket]) => ({
    key,
    method: bucket.method,
    origin: bucket.origin,
    pathPattern: bucket.pathPattern,
    sampleUrl: bucket.sampleUrl,
    count: bucket.count,
    statuses: [...bucket.statuses].sort((a, b) => a - b),
    avgDurationMs: bucket.count > 0 ? Math.round(bucket.totalMs / bucket.count) : 0,
    queryParams: [...bucket.queryParams].sort(),
    authSignals: [...bucket.authSignals].sort(),
    requestMimeType: bucket.requestMimeType,
    responseMimeType: bucket.responseMimeType,
    ...(bucket.requestShape !== undefined ? { requestShape: bucket.requestShape } : {}),
    ...(bucket.responseShape !== undefined ? { responseShape: bucket.responseShape } : {}),
    ...(bucket.sampleRequestBody ? { sampleRequestBody: bucket.sampleRequestBody } : {}),
    ...(bucket.sampleResponseBody ? { sampleResponseBody: bucket.sampleResponseBody } : {})
  }))
}

export function buildHarFromFlowEntries(
  entries: readonly FlowRecordedEntry[],
  session: FlowSessionMeta | null,
  sanitize = true
): Record<string, unknown> {
  return {
    log: {
      version: '1.2',
      creator: { name: 'Orca Chrome Bridge Flow Recorder', version: '2.0.0' },
      comment: sanitize
        ? 'Captured by Orca Chrome Bridge (static assets excluded, sensitive headers redacted).'
        : 'Captured by Orca Chrome Bridge (static assets excluded).',
      pages: session
        ? [
            {
              startedDateTime: session.startedAt,
              id: session.id,
              title: session.title || session.url,
              pageTimings: { onContentLoad: -1, onLoad: -1 },
              _url: session.url,
              _origin: session.origin,
              _name: session.name
            }
          ]
        : [],
      entries: entries.map((entry) => ({
        startedDateTime: entry.startedDateTime,
        time: entry.durationMs,
        _resourceType: entry.resourceType,
        _state: entry.state,
        ...(entry.error ? { _error: entry.error } : {}),
        request: {
          method: entry.request.method,
          url: sanitizeFlowUrl(entry.request.url, sanitize),
          httpVersion: 'HTTP/1.1',
          headers: sanitizeFlowHeaders(entry.request.headers, sanitize),
          queryString: entry.request.queryString.map((q) => ({
            name: q.name,
            value: sanitize && SENSITIVE_QUERY_RE.test(q.name) ? '<REDACTED>' : q.value
          })),
          cookies: [],
          headersSize: -1,
          bodySize: entry.request.bodySize,
          ...(entry.request.postData !== undefined
            ? {
                postData: {
                  mimeType: entry.request.postDataMimeType ?? '',
                  text: entry.request.postData
                }
              }
            : {})
        },
        response: {
          status: entry.response.status,
          statusText: entry.response.statusText,
          httpVersion: 'HTTP/1.1',
          headers: sanitizeFlowHeaders(entry.response.headers, sanitize),
          cookies: [],
          content: {
            size: entry.response.bodySize,
            mimeType: entry.response.mimeType,
            ...(entry.response.bodyText !== undefined ? { text: entry.response.bodyText } : {}),
            ...(entry.response.bodyEncoding ? { encoding: entry.response.bodyEncoding } : {})
          },
          redirectURL: entry.response.redirectUrl,
          headersSize: -1,
          bodySize: entry.response.bodySize
        },
        cache: {},
        timings: { send: 0, wait: entry.durationMs, receive: 0 }
      }))
    }
  }
}
