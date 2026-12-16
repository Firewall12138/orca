import type { BridgeUdsClient } from './uds-client'

export type LocatorTextInput = string | RegExp
export type SerializedTextMatcher = string | { regex: string; flags?: string }

/** Convert string or cross-realm VM RegExp into a JSON-safe matcher for page-agent. */
export function serializeTextMatcher(input: unknown): SerializedTextMatcher | undefined {
  if (input === undefined || input === null) {
    return undefined
  }
  if (typeof input === 'string') {
    return input
  }
  if (
    Object.prototype.toString.call(input) === '[object RegExp]' &&
    typeof (input as { source?: unknown }).source === 'string'
  ) {
    const re = input as { source: string; flags?: unknown }
    return { regex: re.source, flags: typeof re.flags === 'string' ? re.flags : '' }
  }
  if (typeof input === 'number' || typeof input === 'boolean') {
    return String(input)
  }
  return String(input)
}

export type LocatorQuery = {
  kind: 'css' | 'role' | 'text' | 'label' | 'placeholder'
  value: SerializedTextMatcher
  name?: SerializedTextMatcher
  exact?: boolean
  nth?: number
  frameSelector?: string
}

export type LocateResult = {
  found: boolean
  count: number
  refId?: string
  x?: number
  y?: number
  text?: string
  visible?: boolean
  disabled?: boolean
}

export function createTabLocatorFactory(
  client: BridgeUdsClient,
  tabId: number,
  getExpectedUrl: () => string | undefined
) {
  async function waitUntilLocated(query: LocatorQuery, timeoutMs = 4_000): Promise<LocateResult> {
    const deadline = Date.now() + timeoutMs
    while (true) {
      const res = await client.call<LocateResult>('ax.locate', { tabId, query })
      if (res.found && res.refId) {
        return res
      }
      if (Date.now() >= deadline) {
        const desc =
          typeof query.value === 'string'
            ? query.value
            : `/${query.value.regex}/${query.value.flags ?? ''}`
        throw new Error(`Locator timed out (${query.kind}=${desc})`)
      }
      await new Promise((r) => setTimeout(r, 120))
    }
  }

  function createLocator(query: LocatorQuery) {
    return {
      nth(index: number) {
        return createLocator({ ...query, nth: index })
      },
      first() {
        return createLocator({ ...query, nth: 0 })
      },
      async count(): Promise<number> {
        const res = await client.call<LocateResult>('ax.locate', { tabId, query })
        return res.count
      },
      async isVisible(): Promise<boolean> {
        const res = await client.call<LocateResult>('ax.locate', { tabId, query })
        return Boolean(res.found && res.visible)
      },
      async waitFor(timeoutMs = 5_000): Promise<LocateResult> {
        return waitUntilLocated(query, timeoutMs)
      },
      async textContent(timeoutMs = 4_000): Promise<string> {
        const hit = await waitUntilLocated(query, timeoutMs)
        const res = await client.call<{ text?: string }>('ax.act', {
          tabId,
          refId: hit.refId,
          action: 'read'
        })
        return res.text ?? hit.text ?? ''
      },
      async click(options?: { timeoutMs?: number; trusted?: boolean }) {
        const hit = await waitUntilLocated(query, options?.timeoutMs ?? 4_000)
        return client.call('ax.act', {
          tabId,
          refId: hit.refId,
          action: 'click',
          trusted: options?.trusted !== false,
          expectedUrl: getExpectedUrl()
        })
      },
      async fill(value: string, options?: { timeoutMs?: number }) {
        const hit = await waitUntilLocated(query, options?.timeoutMs ?? 4_000)
        return client.call('ax.act', {
          tabId,
          refId: hit.refId,
          action: 'fill',
          value,
          expectedUrl: getExpectedUrl()
        })
      }
    }
  }

  return createLocator
}
