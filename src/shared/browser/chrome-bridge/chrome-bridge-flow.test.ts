import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isStaticFlowResource,
  sanitizeFlowHeaders,
  sanitizeFlowUrl,
  type FlowRecordedEntry
} from './chrome-bridge-flow-core'
import {
  buildHarFromFlowEntries,
  inferJsonShape,
  normalizeEndpointPattern,
  summarizeFlowEntries
} from './chrome-bridge-flow-summary'
import {
  analyzeHarFile,
  distillFlowToScript,
  getSavedFlow,
  listSavedFlows,
  saveFlowHarFile,
  searchSavedFlows
} from '../../../../native/chrome-bridge-mcp/src/flow-distiller'
import { serializeTextMatcher } from '../../../../native/chrome-bridge-mcp/src/tab-locator'
import { matchText } from '../../../../native/chrome-bridge-extension/src/page-agent-dom'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-web-flow-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

function sampleEntry(overrides?: Partial<FlowRecordedEntry>): FlowRecordedEntry {
  return {
    id: 'req-1-1',
    requestId: 'req-1',
    target: 'main',
    resourceType: 'Fetch',
    documentUrl: 'https://bits.bytedance.net/devops/616708096002/develop/detail/3204720',
    startedDateTime: '2026-12-15T12:00:00.000Z',
    durationMs: 142,
    state: 'complete',
    request: {
      method: 'GET',
      url: 'https://bits.bytedance.net/api/v1/dev/3204720/process?space_id=616708096002&token=super-secret-jwt',
      headers: [
        { name: 'Cookie', value: 'sessionid=secret123; csrf_token=xyz999' },
        { name: 'Authorization', value: 'Bearer eyJhbGciOi.secret.sig' },
        { name: 'X-CSRF-Token', value: 'csrf-raw-secret' },
        { name: 'Accept', value: 'application/json' }
      ],
      queryString: [
        { name: 'space_id', value: '616708096002' },
        { name: 'token', value: 'super-secret-jwt' }
      ],
      bodySize: 0
    },
    response: {
      status: 200,
      statusText: 'OK',
      mimeType: 'application/json',
      headers: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Set-Cookie', value: 'sid=top-secret; HttpOnly' }
      ],
      redirectUrl: '',
      bodyText: JSON.stringify({
        code: 200,
        data: { task_id: 3204720, access_token: 'must-redact', pipelines: [{ status: 'SUCCESS' }] }
      }),
      bodySize: 96
    },
    ...overrides
  }
}

describe('Orca Chrome Bridge AI-Native Web Flow Recorder', () => {
  it('filters static assets while keeping JSON APIs even with misleading extensions', () => {
    expect(isStaticFlowResource('Script', 'https://a.com/app.js')).toBe(true)
    expect(isStaticFlowResource('Image', 'https://a.com/logo.png')).toBe(true)
    expect(isStaticFlowResource('Other', 'https://a.com/font.woff2')).toBe(true)
    expect(isStaticFlowResource('Fetch', 'https://a.com/api/data.js', 'application/json')).toBe(
      false
    )
    expect(isStaticFlowResource('XHR', 'https://a.com/api/orders', 'application/json')).toBe(false)
  })

  it('redacts sensitive headers, query params, and JSON keys while preserving auth signals', () => {
    const entry = sampleEntry()
    const safeUrl = sanitizeFlowUrl(entry.request.url, true)
    expect(safeUrl).not.toContain('super-secret-jwt')
    expect(safeUrl).toContain('space_id=616708096002')

    const safeHeaders = sanitizeFlowHeaders(entry.request.headers, true)
    const joined = JSON.stringify(safeHeaders)
    expect(joined).not.toContain('secret123')
    expect(joined).not.toContain('eyJhbGciOi')
    expect(joined).not.toContain('csrf-raw-secret')
    expect(joined).toContain('<REDACTED_COOKIES:sessionid,csrf_token>')
    expect(joined).toContain('Bearer <REDACTED>')

    const shape = inferJsonShape(entry.response.bodyText) as Record<string, unknown>
    expect((shape.data as Record<string, unknown>).access_token).toBe('<redacted>')
  })

  it('clusters endpoints by normalized path pattern and round-trips through HAR + script distillation', async () => {
    const root = await makeTempDir()
    const entries = [
      sampleEntry(),
      sampleEntry({
        id: 'req-2-1',
        request: {
          ...sampleEntry().request,
          url: 'https://bits.bytedance.net/api/v1/dev/9988776/process?space_id=616708096002'
        }
      })
    ]
    expect(normalizeEndpointPattern(entries[0]!.request.url)).toEqual({
      origin: 'https://bits.bytedance.net',
      pathPattern: '/api/v1/dev/:id/process'
    })

    const summary = summarizeFlowEntries(entries, { sanitize: true })
    expect(summary).toHaveLength(1)
    expect(summary[0]?.count).toBe(2)
    expect(summary[0]?.pathPattern).toBe('/api/v1/dev/:id/process')
    expect(summary[0]?.authSignals).toEqual(['auth:bearer', 'cookie', 'csrf:x-csrf-token'])

    // Save sanitized HAR and re-analyze like a legacy web-flow-recorder export.
    const har = buildHarFromFlowEntries(entries, null, true)
    const harPath = await saveFlowHarFile(har, { name: 'bits-dev', root })
    const harText = await fs.readFile(harPath, 'utf8')
    expect(harText).not.toContain('secret123')
    expect(harText).not.toContain('super-secret-jwt')

    const analyzed = await analyzeHarFile(harPath, { urlIncludes: '/process' })
    expect(analyzed.endpoints).toHaveLength(1)

    // Distill reusable script and verify registry search + zero leaked secrets.
    const distilled = await distillFlowToScript(
      {
        name: 'Bits Dev Process Query',
        description: '查询 Bits 开发任务流水线进度',
        mode: 'browser-fetch',
        endpoints: analyzed.endpoints
      },
      root
    )
    const listed = await listSavedFlows(root)
    expect(listed).toHaveLength(1)
    expect(await searchSavedFlows('bits', root)).toHaveLength(1)

    const loaded = await getSavedFlow(distilled.slug, root)
    expect(loaded?.scriptCode).toContain('export async function runInTab')
    expect(loaded?.scriptCode).toContain("credentials: 'include'")
    expect(loaded?.scriptCode).not.toContain('secret123')
    expect(loaded?.skillDoc).toContain('/api/v1/dev/:id/process')
  })

  it('matches serialized RegExp and safely handles non-string locator values without throwing', () => {
    const serialized = serializeTextMatcher(/发布|更新/gi)
    expect(serialized).toEqual({ regex: '发布|更新', flags: 'gi' })
    expect(matchText('立即发布单', serialized)).toBe(true)
    expect(matchText('立即更新单', serialized)).toBe(true)
    expect(matchText('取消操作', serialized)).toBe(false)
    expect(matchText('版本 123', 123)).toBe(true)
    // Legacy broken JSON.stringify(RegExp) -> {} must not throw TypeError.
    expect(matchText('发布', {})).toBe(false)
    expect(matchText('发布', null)).toBe(false)
  })
})
