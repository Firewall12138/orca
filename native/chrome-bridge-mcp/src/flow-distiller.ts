import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  normalizeHeadersRecord,
  type FlowEndpointSummary,
  type FlowRecordedEntry
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-core'
import { summarizeFlowEntries } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-summary'
import {
  renderFlowScriptTemplate,
  renderFlowSkillDoc,
  type SavedFlowRegistryItem
} from './flow-script-templates'

export type { SavedFlowRegistryItem }

export type DistillFlowInput = {
  name: string
  slug?: string
  description?: string
  mode?: 'browser-fetch' | 'node-fetch'
  endpoints: readonly FlowEndpointSummary[]
  outputDir?: string
}

export function resolveWebFlowsRoot(): string {
  return process.env.ORCA_WEB_FLOWS_DIR?.trim() || path.join(os.homedir(), '.orca', 'web-flows')
}

export function toFlowSlug(raw: string): string {
  const ascii = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return ascii || `flow-${Date.now().toString(36)}`
}

async function readRegistry(root: string): Promise<SavedFlowRegistryItem[]> {
  const file = path.join(root, 'registry.json')
  try {
    const raw = await fs.readFile(file, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as SavedFlowRegistryItem[]) : []
  } catch {
    return []
  }
}

async function writeRegistry(root: string, items: SavedFlowRegistryItem[]): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(
    path.join(root, 'registry.json'),
    `${JSON.stringify(items, null, 2)}\n`,
    'utf8'
  )
}

export async function listSavedFlows(
  root = resolveWebFlowsRoot()
): Promise<SavedFlowRegistryItem[]> {
  return readRegistry(root)
}

export async function searchSavedFlows(
  query: string,
  root = resolveWebFlowsRoot()
): Promise<SavedFlowRegistryItem[]> {
  const needle = query.trim().toLowerCase()
  const items = await readRegistry(root)
  if (!needle) {
    return items
  }
  return items.filter((item) => {
    const haystack = [
      item.slug,
      item.name,
      item.description,
      item.origin,
      ...item.endpoints.map((ep) => `${ep.method} ${ep.pathPattern}`)
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(needle)
  })
}

export async function getSavedFlow(
  slug: string,
  root = resolveWebFlowsRoot()
): Promise<{ meta: SavedFlowRegistryItem; scriptCode: string; skillDoc: string } | null> {
  const items = await readRegistry(root)
  const meta = items.find((item) => item.slug === slug)
  if (!meta) {
    return null
  }
  const [scriptCode, skillDoc] = await Promise.all([
    fs.readFile(meta.scriptPath, 'utf8').catch(() => ''),
    fs.readFile(meta.skillPath, 'utf8').catch(() => '')
  ])
  return { meta, scriptCode, skillDoc }
}

export async function saveFlowHarFile(
  har: Record<string, unknown>,
  options?: { filePath?: string; name?: string; root?: string }
): Promise<string> {
  const root = options?.root ?? resolveWebFlowsRoot()
  const target =
    options?.filePath ||
    path.join(
      root,
      'captures',
      `${toFlowSlug(options?.name || 'capture')}-${new Date().toISOString().replace(/[:.]/g, '-')}.har`
    )
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, `${JSON.stringify(har, null, 2)}\n`, 'utf8')
  return target
}

export async function parseHarEntriesFromFile(harPath: string): Promise<FlowRecordedEntry[]> {
  const raw = await fs.readFile(harPath, 'utf8')
  const parsed = JSON.parse(raw) as { log?: { entries?: unknown[] } }
  const rawEntries = Array.isArray(parsed?.log?.entries) ? parsed.log.entries : []
  return rawEntries.map((item, idx) => {
    const rec = (item ?? {}) as Record<string, unknown>
    const req = (rec.request ?? {}) as Record<string, unknown>
    const res = (rec.response ?? {}) as Record<string, unknown>
    const content = (res.content ?? {}) as Record<string, unknown>
    const postDataObj = (req.postData ?? {}) as Record<string, unknown>
    const reqHeaders = normalizeHeadersRecord(req.headers)
    const resHeaders = normalizeHeadersRecord(res.headers)
    const url = String(req.url ?? '')
    const queryString = Array.isArray(req.queryString)
      ? req.queryString.map((q) => ({
          name: String((q as { name?: unknown }).name ?? ''),
          value: String((q as { value?: unknown }).value ?? '')
        }))
      : []
    return {
      id: `har-${idx + 1}`,
      requestId: `har-${idx + 1}`,
      target: 'har',
      resourceType: String(rec._resourceType ?? 'Fetch'),
      documentUrl: '',
      startedDateTime: String(rec.startedDateTime ?? ''),
      durationMs: typeof rec.time === 'number' ? Math.round(rec.time) : 0,
      state: 'complete',
      request: {
        method: String(req.method ?? 'GET').toUpperCase(),
        url,
        headers: reqHeaders,
        queryString,
        ...(typeof postDataObj.text === 'string'
          ? {
              postData: postDataObj.text,
              postDataMimeType: String(postDataObj.mimeType ?? '')
            }
          : {}),
        bodySize: typeof req.bodySize === 'number' ? req.bodySize : 0
      },
      response: {
        status: typeof res.status === 'number' ? res.status : 0,
        statusText: String(res.statusText ?? ''),
        mimeType: String(content.mimeType ?? ''),
        headers: resHeaders,
        redirectUrl: String(res.redirectURL ?? ''),
        ...(typeof content.text === 'string' ? { bodyText: content.text } : {}),
        ...(content.encoding === 'base64' ? { bodyEncoding: 'base64' as const } : {}),
        bodySize: typeof content.size === 'number' ? content.size : 0
      }
    }
  })
}

export async function analyzeHarFile(
  harPath: string,
  options?: { urlIncludes?: string; method?: string; maxBodyChars?: number; sanitize?: boolean }
): Promise<{ totalEntries: number; matchedEntries: number; endpoints: FlowEndpointSummary[] }> {
  const all = await parseHarEntriesFromFile(harPath)
  const filtered = all.filter((entry) => {
    if (
      options?.urlIncludes &&
      !entry.request.url.toLowerCase().includes(options.urlIncludes.toLowerCase())
    ) {
      return false
    }
    if (options?.method && entry.request.method !== options.method.toUpperCase()) {
      return false
    }
    return true
  })
  return {
    totalEntries: all.length,
    matchedEntries: filtered.length,
    endpoints: summarizeFlowEntries(filtered, {
      maxBodyChars: options?.maxBodyChars ?? 600,
      sanitize: options?.sanitize !== false
    })
  }
}

export async function distillFlowToScript(
  input: DistillFlowInput,
  root = resolveWebFlowsRoot()
): Promise<SavedFlowRegistryItem> {
  if (!input.endpoints.length) {
    throw new Error('No endpoints available to distill; record requests or adjust filters first.')
  }
  const slug = toFlowSlug(input.slug || input.name)
  const mode = input.mode ?? 'browser-fetch'
  const primary = input.endpoints[0]!
  const dir = input.outputDir || path.join(root, 'scripts', slug)
  await fs.mkdir(dir, { recursive: true })
  const scriptPath = path.join(dir, `${slug}.mjs`)
  const metaPath = path.join(dir, 'meta.json')
  const skillPath = path.join(dir, 'SKILL.md')
  const description = input.description?.trim() || `Distilled API flow for ${primary.origin}`

  const item: SavedFlowRegistryItem = {
    slug,
    name: input.name.trim() || slug,
    description,
    origin: primary.origin,
    mode,
    scriptPath,
    skillPath,
    endpoints: input.endpoints.map((ep) => ({
      method: ep.method,
      pathPattern: ep.pathPattern,
      queryParams: ep.queryParams,
      authSignals: ep.authSignals
    })),
    updatedAt: new Date().toISOString()
  }
  const scriptCode = renderFlowScriptTemplate(
    { slug: item.slug, name: item.name, description, origin: item.origin, mode },
    primary,
    input.endpoints
  )
  const skillDoc = renderFlowSkillDoc(item, input.endpoints)
  await Promise.all([
    fs.writeFile(scriptPath, scriptCode, 'utf8'),
    fs.writeFile(
      metaPath,
      `${JSON.stringify({ meta: item, endpoints: input.endpoints }, null, 2)}\n`,
      'utf8'
    ),
    fs.writeFile(skillPath, skillDoc, 'utf8')
  ])
  const existing = await readRegistry(root)
  const next = [item, ...existing.filter((entry) => entry.slug !== slug)]
  await writeRegistry(root, next)
  return item
}
