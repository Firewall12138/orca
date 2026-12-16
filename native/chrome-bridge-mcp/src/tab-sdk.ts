import { createSavedFlowsApi, createTabFlowApi } from './tab-flow-sdk'
import { createTabLocatorFactory, serializeTextMatcher, type LocatorTextInput } from './tab-locator'
import type { BridgeUdsClient } from './uds-client'

export type ReplEmission =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }

export function createBrowserSdk(
  client: BridgeUdsClient,
  sessionId: string,
  emit: (item: ReplEmission) => void,
  getSignal?: () => AbortSignal | undefined
) {
  function makeTab(tabId: number, initialUrl = '') {
    let lastKnownUrl = initialUrl
    const createLocator = createTabLocatorFactory(client, tabId, () => lastKnownUrl || undefined)

    const ax = {
      async get(options?: {
        disableDiffing?: boolean
        interactiveOnly?: boolean
        forceCdp?: boolean
      }) {
        const res = await client.call<{
          text: string
          url: string
          title: string
          isDiff: boolean
        }>('ax.snapshot', { tabId, ...options })
        if (res.url) {
          lastKnownUrl = res.url
        }
        return res
      },
      async write(
        mode: 'state' | 'screenshot' | 'both' = 'state',
        options?: { disableDiffing?: boolean; interactiveOnly?: boolean }
      ) {
        if (mode === 'state' || mode === 'both') {
          const snap = await ax.get(options)
          emit({ type: 'text', text: snap.text })
        }
        if (mode === 'screenshot' || mode === 'both') {
          const shot = await client.call<{ mimeType: string; base64: string }>('page.screenshot', {
            tabId
          })
          emit({ type: 'image', mimeType: shot.mimeType, data: shot.base64 })
        }
      },
      async click(refId: string, options?: { trusted?: boolean }) {
        return client.call('ax.act', {
          tabId,
          refId,
          action: 'click',
          trusted: options?.trusted !== false,
          expectedUrl: lastKnownUrl || undefined
        })
      },
      async fill(refId: string, value: string) {
        return client.call('ax.act', {
          tabId,
          refId,
          action: 'fill',
          value,
          expectedUrl: lastKnownUrl || undefined
        })
      },
      async pressKey(refId: string | null, key: string) {
        if (refId) {
          await client.call('ax.act', { tabId, refId, action: 'focus' })
        }
        return client.call('cua.input', {
          tabId,
          kind: 'key',
          key,
          expectedUrl: lastKnownUrl || undefined
        })
      },
      async scroll(
        target: string | [number, number],
        direction: 'up' | 'down' | 'left' | 'right',
        pages = 1
      ) {
        if (Array.isArray(target)) {
          const delta = Math.round(pages * 500)
          return client.call('cua.input', {
            tabId,
            kind: 'wheel',
            x: target[0],
            y: target[1],
            deltaX: direction === 'left' ? -delta : direction === 'right' ? delta : 0,
            deltaY: direction === 'up' ? -delta : direction === 'down' ? delta : 0
          })
        }
        return client.call('ax.act', { tabId, refId: target, action: 'scroll', direction, pages })
      }
    }

    const cua = {
      move: (x: number, y: number) => client.call('cua.input', { tabId, kind: 'move', x, y }),
      click: (x: number, y: number, button: 'left' | 'right' | 'middle' = 'left') =>
        client.call('cua.input', {
          tabId,
          kind: 'click',
          x,
          y,
          button,
          expectedUrl: lastKnownUrl || undefined
        }),
      dblclick: (x: number, y: number) =>
        client.call('cua.input', {
          tabId,
          kind: 'dblclick',
          x,
          y,
          expectedUrl: lastKnownUrl || undefined
        }),
      drag: (x: number, y: number, toX: number, toY: number) =>
        client.call('cua.input', {
          tabId,
          kind: 'drag',
          x,
          y,
          toX,
          toY,
          expectedUrl: lastKnownUrl || undefined
        }),
      type: (text: string) =>
        client.call('cua.input', {
          tabId,
          kind: 'type',
          text,
          expectedUrl: lastKnownUrl || undefined
        }),
      key: (key: string) =>
        client.call('cua.input', {
          tabId,
          kind: 'key',
          key,
          expectedUrl: lastKnownUrl || undefined
        })
    }

    const page = {
      async goto(url: string, timeoutMs = 8_000) {
        const res = await client.call<{ url: string; title: string }>('tab.navigate', {
          tabId,
          url,
          timeoutMs
        })
        lastKnownUrl = res.url
        return res
      },
      eval: <T = unknown>(expression: string) =>
        client
          .call<{ value: T }>('page.eval', {
            tabId,
            expression,
            expectedUrl: lastKnownUrl || undefined
          })
          .then((r) => r.value),
      upload: (selector: string, files: string[]) =>
        client.call('page.upload', {
          tabId,
          selector,
          files,
          expectedUrl: lastKnownUrl || undefined
        }),
      consoleLogs: (limit = 100) => client.call('page.logs', { tabId, limit }),
      networkRequests: (limit = 100) => client.call('page.network', { tabId, limit }),
      downloads: () => client.call('page.downloads', {}),
      readArticle: () =>
        client.call<{ title: string; url: string; text: string }>('page.readArticle', { tabId }),
      async waitFor(options: { text?: string; timeoutMs?: number }) {
        const deadline = Date.now() + (options.timeoutMs ?? 8_000)
        while (true) {
          const snap = await ax.get({ disableDiffing: true })
          if (!options.text || snap.text.toLowerCase().includes(options.text.toLowerCase())) {
            return snap
          }
          if (Date.now() >= deadline) {
            throw new Error(`waitFor timed out waiting for "${options.text}"`)
          }
          await new Promise((r) => setTimeout(r, 200))
        }
      }
    }

    return {
      id: tabId,
      ax,
      cua,
      page,
      flow: createTabFlowApi(client, tabId),
      locator: (css: string) => createLocator({ kind: 'css', value: css }),
      getByRole: (role: string, opts?: { name?: LocatorTextInput; exact?: boolean }) =>
        createLocator({
          kind: 'role',
          value: String(role),
          name: serializeTextMatcher(opts?.name),
          exact: opts?.exact
        }),
      getByText: (text: LocatorTextInput, opts?: { exact?: boolean }) =>
        createLocator({
          kind: 'text',
          value: serializeTextMatcher(text) ?? '',
          exact: opts?.exact
        }),
      getByPlaceholder: (text: LocatorTextInput, opts?: { exact?: boolean }) =>
        createLocator({
          kind: 'placeholder',
          value: serializeTextMatcher(text) ?? '',
          exact: opts?.exact
        }),
      getByLabel: (text: LocatorTextInput, opts?: { exact?: boolean }) =>
        createLocator({
          kind: 'label',
          value: serializeTextMatcher(text) ?? '',
          exact: opts?.exact
        }),
      frameLocator: (frameSelector: string) => ({
        locator: (css: string) => createLocator({ kind: 'css', value: css, frameSelector }),
        getByText: (text: LocatorTextInput, opts?: { exact?: boolean }) =>
          createLocator({
            kind: 'text',
            value: serializeTextMatcher(text) ?? '',
            exact: opts?.exact,
            frameSelector
          }),
        getByRole: (role: string, opts?: { name?: LocatorTextInput; exact?: boolean }) =>
          createLocator({
            kind: 'role',
            value: String(role),
            name: serializeTextMatcher(opts?.name),
            exact: opts?.exact,
            frameSelector
          })
      }),
      focus: () => client.call('tabs.focus', { tabId }),
      detach: () => client.call('tabs.detach', { tabId }),
      close: () => client.call('tabs.close', { tabId })
    }
  }

  return {
    flows: createSavedFlowsApi(),
    async listTabs() {
      return client.call<{
        tabs: { id: number; title: string; url: string; active: boolean; attached: boolean }[]
      }>('tabs.list', {})
    },
    async open(url = 'about:blank', options?: { active?: boolean; sessionTitle?: string }) {
      const res = await client.call<{ tabId: number; url: string }>('tabs.open', {
        url,
        active: options?.active === true,
        sessionId,
        sessionTitle: options?.sessionTitle
      })
      return makeTab(res.tabId, res.url)
    },
    async claim(tabId: number, sessionTitle?: string) {
      const res = await client.call<{ tabId: number; url: string }>('tabs.claim', {
        tabId,
        sessionId,
        sessionTitle
      })
      return makeTab(res.tabId, res.url)
    },
    async claimOrOpen(options: { url?: string; titleIncludes?: string; active?: boolean }) {
      const { tabs } = await this.listTabs()
      const match = tabs.find(
        (t) =>
          (options.url && t.url.startsWith(options.url)) ||
          (options.titleIncludes &&
            t.title.toLowerCase().includes(options.titleIncludes.toLowerCase()))
      )
      if (match) {
        return this.claim(match.id)
      }
      return this.open(options.url ?? 'about:blank', { active: options.active })
    },
    tab: (tabId: number) => makeTab(tabId),
    sleep: (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const signal = getSignal?.()
        if (signal?.aborted) {
          reject(new Error('Interrupted by user'))
          return
        }
        const onAbort = () => {
          clearTimeout(timer)
          reject(new Error('Interrupted by user'))
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
  }
}
