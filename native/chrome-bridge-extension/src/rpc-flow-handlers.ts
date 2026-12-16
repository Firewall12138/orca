import { bridgeString } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import type { FlowDumpOptions } from './cdp-flow-recorder'
import type { DispatchContext } from './rpc-dispatch'

function parseDumpOptions(p: Record<string, unknown>): FlowDumpOptions {
  return {
    format: p.format === 'entries' || p.format === 'har' ? p.format : 'summary',
    limit: typeof p.limit === 'number' ? p.limit : undefined,
    urlIncludes: bridgeString(p.urlIncludes),
    method: bridgeString(p.method),
    statusMin: typeof p.statusMin === 'number' ? p.statusMin : undefined,
    includeHeaders: p.includeHeaders !== false,
    includeBodies: p.includeBodies !== false,
    maxBodyChars: typeof p.maxBodyChars === 'number' ? p.maxBodyChars : undefined,
    sanitize: p.sanitize !== false
  }
}

export async function handleFlowRpc(
  ctx: DispatchContext,
  method: string,
  tabId: number,
  p: Record<string, unknown>
): Promise<unknown> {
  if (method === 'page.flowStart') {
    const session = await ctx.cdp.startFlowRecording(tabId, {
      name: bridgeString(p.name),
      urlFilter: bridgeString(p.urlFilter),
      crossOrigin: p.crossOrigin === 'pause' ? 'pause' : 'keep',
      captureBodies: p.captureBodies !== false,
      maxBodyBytes: typeof p.maxBodyBytes === 'number' ? p.maxBodyBytes : undefined,
      clearPrevious: p.clearPrevious !== false
    })
    await ctx.groups.setTabState(tabId, 'running')
    return { recording: true, session }
  }
  if (method === 'page.flowStop') {
    const session = ctx.cdp.stopFlowRecording(tabId, bridgeString(p.reason) || 'stopped')
    return p.dump === true
      ? ctx.cdp.flow.dump(tabId, parseDumpOptions(p))
      : { recording: false, session }
  }
  if (method === 'page.flowStatus') {
    return ctx.cdp.flow.getStatus(tabId)
  }
  if (method === 'page.flowDump') {
    return ctx.cdp.flow.dump(tabId, parseDumpOptions(p))
  }
  ctx.cdp.flow.clear(tabId)
  return { cleared: true }
}
