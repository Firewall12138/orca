export type FlowHeader = {
  name: string
  value: string
}

export type FlowRecordedEntry = {
  id: string
  requestId: string
  target: string
  resourceType: string
  documentUrl: string
  startedDateTime: string
  durationMs: number
  state: 'pending' | 'complete' | 'incomplete'
  error?: string
  canceled?: boolean
  redirectHop?: boolean
  fromCache?: boolean
  request: {
    method: string
    url: string
    headers: FlowHeader[]
    queryString: { name: string; value: string }[]
    postData?: string
    postDataMimeType?: string
    bodySize: number
    bodyUnavailable?: string
  }
  response: {
    status: number
    statusText: string
    mimeType: string
    headers: FlowHeader[]
    redirectUrl: string
    bodyText?: string
    bodyEncoding?: 'base64'
    bodySize: number
    bodyTruncated?: boolean
    bodyUnavailable?: string
  }
}

export type FlowSessionMeta = {
  id: string
  tabId: number
  name: string
  origin: string
  url: string
  title: string
  startedAt: string
  endedAt?: string
  stopReason?: string
  urlFilter?: string
  crossOrigin: 'keep' | 'pause'
  filteredCount: number
  capturedCount: number
}

export type FlowEndpointSummary = {
  key: string
  method: string
  origin: string
  pathPattern: string
  sampleUrl: string
  count: number
  statuses: number[]
  avgDurationMs: number
  queryParams: string[]
  authSignals: string[]
  requestMimeType: string
  responseMimeType: string
  requestShape?: unknown
  responseShape?: unknown
  sampleRequestBody?: string
  sampleResponseBody?: string
}

export const STATIC_RESOURCE_TYPES = new Set(['Stylesheet', 'Script', 'Image', 'Media', 'Font'])

const STATIC_PATH_RE =
  /\.(?:css|m?js|cjs|map|png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|mp[34]|webm|ogg|wav|aac|flac|mov|m4[av]|ts|wasm)$/i

const SENSITIVE_HEADER_RE =
  /^(?:cookie|set-cookie|authorization|proxy-authorization|x-api-key|api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|x-sec-.*|tt-csrf-token|x-tt-token|x-byted-.*token)$/i

export const SENSITIVE_QUERY_RE =
  /(?:^|_)(?:token|access_token|auth|secret|signature|sig|apikey|api_key|ticket|session|jwt|passwd|password|cookie)$/i

export function isHttpUrl(url: string | undefined): boolean {
  return /^https?:\/\//i.test(url ?? '')
}

export function extractOrigin(url: string | undefined): string {
  try {
    const parsed = new URL(url ?? '')
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : ''
  } catch {
    return ''
  }
}

export function isStaticFlowResource(type: string, url: string, mime = ''): boolean {
  if (STATIC_RESOURCE_TYPES.has(type)) {
    return true
  }
  const cleanMime = mime.split(';')[0]?.trim().toLowerCase() ?? ''
  if (
    /^(?:image|audio|video|font)\//.test(cleanMime) ||
    /^(?:text\/css|(?:text|application)\/(?:x-)?(?:java|ecma)script|application\/(?:wasm|font-woff|vnd\.ms-fontobject))$/.test(
      cleanMime
    )
  ) {
    return true
  }
  if (!['Fetch', 'XHR', 'Document'].includes(type)) {
    try {
      if (STATIC_PATH_RE.test(new URL(url).pathname)) {
        return true
      }
    } catch {
      return false
    }
  }
  if (cleanMime) {
    return false
  }
  try {
    return STATIC_PATH_RE.test(new URL(url).pathname)
  } catch {
    return false
  }
}

export function normalizeHeadersRecord(input: unknown): FlowHeader[] {
  if (Array.isArray(input)) {
    return input
      .filter(
        (item): item is { name: string; value: string } =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { name?: unknown }).name === 'string'
      )
      .map((item) => ({ name: item.name, value: String(item.value ?? '') }))
  }
  if (typeof input !== 'object' || input === null) {
    return []
  }
  const out: FlowHeader[] = []
  for (const [name, raw] of Object.entries(input)) {
    for (const part of String(raw ?? '').split('\n')) {
      out.push({ name, value: part })
    }
  }
  return out
}

export function findHeaderValue(list: readonly FlowHeader[], key: string): string {
  const target = key.toLowerCase()
  return list.find((item) => item.name.toLowerCase() === target)?.value ?? ''
}

export function sanitizeFlowHeaders(list: readonly FlowHeader[], sanitize = true): FlowHeader[] {
  if (!sanitize) {
    return list.map((h) => ({ ...h }))
  }
  return list.map((h) => {
    if (!SENSITIVE_HEADER_RE.test(h.name)) {
      return { ...h }
    }
    if (h.name.toLowerCase() === 'authorization') {
      const scheme = h.value.split(/\s+/)[0] || 'Auth'
      return { name: h.name, value: `${scheme} <REDACTED>` }
    }
    if (h.name.toLowerCase() === 'cookie') {
      const names = h.value
        .split(';')
        .map((part) => part.split('=')[0]?.trim())
        .filter(Boolean)
        .slice(0, 12)
      return {
        name: h.name,
        value: names.length > 0 ? `<REDACTED_COOKIES:${names.join(',')}>` : '<REDACTED>'
      }
    }
    return { name: h.name, value: '<REDACTED>' }
  })
}

export function sanitizeFlowUrl(rawUrl: string, sanitize = true): string {
  if (!sanitize) {
    return rawUrl
  }
  try {
    const parsed = new URL(rawUrl)
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_RE.test(key)) {
        parsed.searchParams.set(key, '<REDACTED>')
      }
    }
    return parsed.toString()
  } catch {
    return rawUrl
  }
}
export function extractAuthSignals(headers: readonly FlowHeader[]): string[] {
  const signals = new Set<string>()
  for (const h of headers) {
    const lower = h.name.toLowerCase()
    if (lower === 'cookie' && h.value.trim()) {
      signals.add('cookie')
    } else if (lower === 'authorization' && h.value.trim()) {
      signals.add(`auth:${(h.value.split(/\s+/)[0] || 'header').toLowerCase()}`)
    } else if (/csrf|xsrf/i.test(lower)) {
      signals.add(`csrf:${lower}`)
    } else if (SENSITIVE_HEADER_RE.test(lower)) {
      signals.add(`header:${lower}`)
    }
  }
  return [...signals].sort()
}
