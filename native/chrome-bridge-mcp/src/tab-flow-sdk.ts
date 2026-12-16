import type { FlowEndpointSummary } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-core'
import {
  analyzeHarFile,
  distillFlowToScript,
  getSavedFlow,
  listSavedFlows,
  saveFlowHarFile,
  searchSavedFlows
} from './flow-distiller'
import type { BridgeUdsClient } from './uds-client'

export type TabFlowDumpOptions = {
  format?: 'summary' | 'entries' | 'har'
  limit?: number
  urlIncludes?: string
  method?: string
  statusMin?: number
  includeHeaders?: boolean
  includeBodies?: boolean
  maxBodyChars?: number
  sanitize?: boolean
}

export function createTabFlowApi(client: BridgeUdsClient, tabId: number) {
  const dump = (options?: TabFlowDumpOptions) =>
    client.call<Record<string, unknown>>('page.flowDump', { tabId, ...options })

  return {
    start: (options?: {
      name?: string
      urlFilter?: string
      crossOrigin?: 'keep' | 'pause'
      captureBodies?: boolean
      maxBodyBytes?: number
      clearPrevious?: boolean
    }) => client.call('page.flowStart', { tabId, ...options }),
    stop: (options?: TabFlowDumpOptions & { dump?: boolean; reason?: string }) =>
      client.call('page.flowStop', { tabId, ...options }),
    status: () => client.call('page.flowStatus', { tabId }),
    clear: () => client.call('page.flowClear', { tabId }),
    dump,
    async waitForRequest(options: {
      urlIncludes?: string
      method?: string
      statusMin?: number
      timeoutMs?: number
    }) {
      const deadline = Date.now() + (options.timeoutMs ?? 10_000)
      while (true) {
        const res = await dump({
          format: 'entries',
          urlIncludes: options.urlIncludes,
          method: options.method,
          statusMin: options.statusMin,
          limit: 5
        })
        const entries = Array.isArray(res.entries) ? res.entries : []
        const finished = entries.find((item) => (item as { state?: string }).state === 'complete')
        if (finished) {
          return finished
        }
        if (Date.now() >= deadline) {
          throw new Error(
            `waitForRequest timed out (${options.urlIncludes ?? 'any'} ${options.method ?? ''})`
          )
        }
        await new Promise((r) => setTimeout(r, 250))
      }
    },
    async saveHar(
      filePath?: string,
      options?: { name?: string; urlIncludes?: string; sanitize?: boolean }
    ) {
      const res = await dump({
        format: 'har',
        urlIncludes: options?.urlIncludes,
        sanitize: options?.sanitize !== false,
        limit: 500
      })
      const har = (res.har ?? { log: { version: '1.2', entries: [] } }) as Record<string, unknown>
      const savedPath = await saveFlowHarFile(har, { filePath, name: options?.name })
      return { path: savedPath, totalMatched: res.totalMatched ?? 0 }
    },
    async distillScript(options: {
      name: string
      slug?: string
      description?: string
      urlIncludes?: string
      method?: string
      mode?: 'browser-fetch' | 'node-fetch'
      outputDir?: string
      endpoints?: FlowEndpointSummary[]
    }) {
      let endpoints = options.endpoints
      if (!endpoints) {
        const res = await dump({
          format: 'summary',
          urlIncludes: options.urlIncludes,
          method: options.method,
          sanitize: true,
          limit: 300
        })
        endpoints = Array.isArray(res.endpoints) ? (res.endpoints as FlowEndpointSummary[]) : []
      }
      return distillFlowToScript({
        name: options.name,
        slug: options.slug,
        description: options.description,
        mode: options.mode ?? 'browser-fetch',
        outputDir: options.outputDir,
        endpoints
      })
    }
  }
}

export function createSavedFlowsApi() {
  return {
    list: () => listSavedFlows(),
    search: (query: string) => searchSavedFlows(query),
    get: (slug: string) => getSavedFlow(slug),
    analyzeHar: (
      harPath: string,
      options?: { urlIncludes?: string; method?: string; maxBodyChars?: number; sanitize?: boolean }
    ) => analyzeHarFile(harPath, options),
    async distillFromHar(
      harPath: string,
      options: {
        name: string
        slug?: string
        description?: string
        urlIncludes?: string
        method?: string
        mode?: 'browser-fetch' | 'node-fetch'
        outputDir?: string
      }
    ) {
      const analyzed = await analyzeHarFile(harPath, {
        urlIncludes: options.urlIncludes,
        method: options.method,
        sanitize: true
      })
      return distillFlowToScript({
        name: options.name,
        slug: options.slug,
        description: options.description,
        mode: options.mode ?? 'browser-fetch',
        outputDir: options.outputDir,
        endpoints: analyzed.endpoints
      })
    }
  }
}
