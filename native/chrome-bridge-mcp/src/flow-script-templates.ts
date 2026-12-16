import {
  sanitizeFlowUrl,
  type FlowEndpointSummary
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-core'

export type SavedFlowRegistryItem = {
  slug: string
  name: string
  description: string
  origin: string
  mode: 'browser-fetch' | 'node-fetch'
  scriptPath: string
  skillPath: string
  endpoints: {
    method: string
    pathPattern: string
    queryParams: string[]
    authSignals: string[]
  }[]
  updatedAt: string
}

export function renderFlowScriptTemplate(
  meta: {
    slug: string
    name: string
    description: string
    origin: string
    mode: 'browser-fetch' | 'node-fetch'
  },
  primary: FlowEndpointSummary,
  endpoints: readonly FlowEndpointSummary[]
): string {
  const specJson = JSON.stringify(
    endpoints.map((ep) => ({
      method: ep.method,
      origin: ep.origin,
      pathPattern: ep.pathPattern,
      sampleUrl: sanitizeFlowUrl(ep.sampleUrl, true),
      queryParams: ep.queryParams,
      authSignals: ep.authSignals,
      requestMimeType: ep.requestMimeType
    })),
    null,
    2
  )
  if (meta.mode === 'browser-fetch') {
    return [
      `// Auto-distilled by Orca Chrome Bridge AI-Native Web Flow Recorder`,
      `// Flow: ${meta.name} (${meta.slug})`,
      `// Mode: browser-fetch (reuses live logged-in Chrome tab session; zero cookies/tokens persisted)`,
      `export const FLOW_META = ${JSON.stringify(meta, null, 2)};`,
      `export const ENDPOINTS = ${specJson};`,
      ``,
      `export function buildUrl(basePath, { pathParams = {}, query = {} } = {}) {`,
      `  let resolved = basePath;`,
      `  for (const [k, v] of Object.entries(pathParams)) {`,
      `    resolved = resolved.replace(new RegExp(':' + k + '(?=/|$)'), encodeURIComponent(String(v)));`,
      `  }`,
      `  const url = new URL(resolved, ${JSON.stringify(primary.origin || 'https://example.com')});`,
      `  for (const [k, v] of Object.entries(query)) {`,
      `    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));`,
      `  }`,
      `  return url.toString();`,
      `}`,
      ``,
      `/** Execute an endpoint inside an authenticated Orca Chrome Bridge tab. */`,
      `export async function runInTab(tab, options = {}) {`,
      `  const ep = ENDPOINTS[options.endpointIndex ?? 0] ?? ENDPOINTS[0];`,
      `  const url = options.url || buildUrl(ep.pathPattern, options);`,
      `  const method = options.method || ep.method || 'GET';`,
      `  const headers = { ...(ep.requestMimeType ? { 'content-type': ep.requestMimeType } : {}), ...(options.headers || {}) };`,
      `  const body = options.body === undefined ? undefined : typeof options.body === 'string' ? options.body : JSON.stringify(options.body);`,
      `  const payload = JSON.stringify({ url, method, headers, body });`,
      `  return tab.page.eval(\`(async () => {`,
      `    const cfg = \${payload};`,
      `    const res = await fetch(cfg.url, {`,
      `      method: cfg.method,`,
      `      credentials: 'include',`,
      `      headers: cfg.headers,`,
      `      ...(cfg.body !== undefined ? { body: cfg.body } : {})`,
      `    });`,
      `    const text = await res.text();`,
      `    let json = null;`,
      `    try { json = JSON.parse(text); } catch {}`,
      `    return { ok: res.ok, status: res.status, url: cfg.url, json, text: json ? undefined : text.slice(0, 4000) };`,
      `  })()\`);`,
      `}`,
      ``
    ].join('\n')
  }
  return [
    `#!/usr/bin/env node`,
    `// Auto-distilled by Orca Chrome Bridge AI-Native Web Flow Recorder`,
    `// Flow: ${meta.name} (${meta.slug})`,
    `// Mode: node-fetch (pass credentials via env FLOW_AUTH_HEADER / FLOW_COOKIE_HEADER; never hardcode secrets)`,
    `export const FLOW_META = ${JSON.stringify(meta, null, 2)};`,
    `export const ENDPOINTS = ${specJson};`,
    ``,
    `export async function runFlow(options = {}) {`,
    `  const ep = ENDPOINTS[options.endpointIndex ?? 0] ?? ENDPOINTS[0];`,
    `  const url = new URL(options.path || ep.pathPattern, ep.origin);`,
    `  for (const [k, v] of Object.entries(options.query || {})) {`,
    `    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));`,
    `  }`,
    `  const headers = { ...(ep.requestMimeType ? { 'content-type': ep.requestMimeType } : {}), ...(options.headers || {}) };`,
    `  if (process.env.FLOW_AUTH_HEADER && !headers.authorization) headers.authorization = process.env.FLOW_AUTH_HEADER;`,
    `  if (process.env.FLOW_COOKIE_HEADER && !headers.cookie) headers.cookie = process.env.FLOW_COOKIE_HEADER;`,
    `  const body = options.body === undefined ? undefined : typeof options.body === 'string' ? options.body : JSON.stringify(options.body);`,
    `  const res = await fetch(url, { method: options.method || ep.method, headers, ...(body !== undefined ? { body } : {}) });`,
    `  const text = await res.text();`,
    `  let json = null;`,
    `  try { json = JSON.parse(text); } catch {}`,
    `  return { ok: res.ok, status: res.status, url: url.toString(), json, text: json ? undefined : text.slice(0, 4000) };`,
    `}`,
    ``
  ].join('\n')
}

export function renderFlowSkillDoc(
  item: SavedFlowRegistryItem,
  endpoints: readonly FlowEndpointSummary[]
): string {
  const epLines = endpoints.map((ep, idx) => {
    const queryInfo = ep.queryParams.length ? ` query=[${ep.queryParams.join(', ')}]` : ''
    const authInfo = ep.authSignals.length ? ` auth=[${ep.authSignals.join(', ')}]` : ''
    return `${idx}. \`${ep.method} ${ep.origin}${ep.pathPattern}\` (statuses=${ep.statuses.join(',') || 'n/a'}${queryInfo}${authInfo})`
  })
  return [
    `# Web Flow Script: ${item.name}`,
    ``,
    `- **Slug**: \`${item.slug}\``,
    `- **Origin**: \`${item.origin}\``,
    `- **Mode**: \`${item.mode}\``,
    `- **Script**: \`${item.scriptPath}\``,
    `- **Description**: ${item.description}`,
    ``,
    `## Distilled Endpoints`,
    ...epLines,
    ``,
    `## Reuse in Orca Chrome Bridge REPL`,
    `\`\`\`js`,
    `const mod = await import(${JSON.stringify(item.scriptPath)});`,
    item.mode === 'browser-fetch'
      ? `const tab = await browser.claimOrOpen({ url: ${JSON.stringify(item.origin)} });\nconst res = await mod.runInTab(tab, { query: {} });\nprint(res);`
      : `const res = await mod.runFlow({ query: {} });\nprint(res);`,
    `\`\`\``,
    ``
  ].join('\n')
}
