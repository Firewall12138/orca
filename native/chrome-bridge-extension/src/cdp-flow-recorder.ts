import {
  extractOrigin,
  type FlowSessionMeta
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-core'
import {
  buildHarFromFlowEntries,
  sanitizeFlowEntryForDump,
  summarizeFlowEntries
} from '../../../src/shared/browser/chrome-bridge/chrome-bridge-flow-summary'
import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import {
  handleFlowNetworkEvent,
  type SendTargetCmd,
  type TabFlowState
} from './cdp-flow-network-handler'

const DEFAULT_MAX_BODY_BYTES = 512 * 1024

export type FlowStartOptions = {
  name?: string
  urlFilter?: string
  crossOrigin?: 'keep' | 'pause'
  captureBodies?: boolean
  maxBodyBytes?: number
  clearPrevious?: boolean
}

export type FlowDumpOptions = {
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

function compileFilter(raw: string | undefined): RegExp | null {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return null
  }
  try {
    return new RegExp(trimmed, 'i')
  } catch {
    return new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  }
}

function setRecBadge(tabId: number, recording: boolean): void {
  void chrome.action?.setBadgeText?.({ tabId, text: recording ? 'REC' : '' }).catch(() => {})
  if (recording) {
    void chrome.action?.setBadgeBackgroundColor?.({ tabId, color: '#df5546' }).catch(() => {})
  }
}

export class CdpFlowRecorder {
  private readonly tabs = new Map<number, TabFlowState>()

  isRecording(tabId: number): boolean {
    return this.tabs.get(tabId)?.recording === true
  }

  getRecordingTabIds(): number[] {
    return [...this.tabs.entries()].filter(([, s]) => s.recording).map(([id]) => id)
  }

  start(
    tabId: number,
    tabInfo: { url: string; title: string },
    options: FlowStartOptions = {}
  ): FlowSessionMeta {
    const prev = this.tabs.get(tabId)
    const keepEntries = options.clearPrevious === false && prev ? [...prev.entries] : []
    const session: FlowSessionMeta = {
      id: `flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      tabId,
      name: options.name?.trim() || tabInfo.title || tabInfo.url || `tab-${tabId}`,
      origin: extractOrigin(tabInfo.url),
      url: tabInfo.url,
      title: tabInfo.title,
      startedAt: new Date().toISOString(),
      ...(options.urlFilter?.trim() ? { urlFilter: options.urlFilter.trim() } : {}),
      crossOrigin: options.crossOrigin === 'pause' ? 'pause' : 'keep',
      filteredCount: 0,
      capturedCount: keepEntries.length
    }
    this.tabs.set(tabId, {
      recording: true,
      session,
      captureBodies: options.captureBodies !== false,
      maxBodyBytes: Math.min(
        5 * 1024 * 1024,
        Math.max(4096, options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES)
      ),
      urlFilterRe: compileFilter(options.urlFilter),
      entries: keepEntries,
      chains: new Map()
    })
    setRecBadge(tabId, true)
    return { ...session }
  }

  stop(tabId: number, reason = 'stopped'): FlowSessionMeta | null {
    const state = this.tabs.get(tabId)
    if (!state) {
      return null
    }
    if (state.recording) {
      state.recording = false
      state.session.endedAt = new Date().toISOString()
      state.session.stopReason = reason
      for (const entry of state.entries) {
        if (entry.state === 'pending') {
          entry.state = 'incomplete'
          entry.error = entry.error || reason
        }
      }
      state.chains.clear()
      setRecBadge(tabId, false)
    }
    return { ...state.session, capturedCount: state.entries.length }
  }

  clear(tabId: number): void {
    const state = this.tabs.get(tabId)
    if (!state) {
      return
    }
    state.entries = []
    state.chains.clear()
    state.session.capturedCount = 0
    state.session.filteredCount = 0
  }

  cleanupTab(tabId: number): void {
    this.stop(tabId, 'debugger_detached')
  }

  getStatus(tabId: number): { recording: boolean; session: FlowSessionMeta | null } {
    const state = this.tabs.get(tabId)
    if (!state) {
      return { recording: false, session: null }
    }
    return {
      recording: state.recording,
      session: { ...state.session, capturedCount: state.entries.length }
    }
  }

  dump(tabId: number, options: FlowDumpOptions = {}): Record<string, unknown> {
    const state = this.tabs.get(tabId)
    const sanitize = options.sanitize !== false
    const format = options.format ?? 'summary'
    const all = state?.entries ?? []
    const filtered = all.filter((entry) => {
      if (
        options.urlIncludes &&
        !entry.request.url.toLowerCase().includes(options.urlIncludes.toLowerCase())
      ) {
        return false
      }
      if (options.method && entry.request.method.toUpperCase() !== options.method.toUpperCase()) {
        return false
      }
      if (typeof options.statusMin === 'number' && entry.response.status < options.statusMin) {
        return false
      }
      return true
    })
    const limit = typeof options.limit === 'number' && options.limit > 0 ? options.limit : 200
    const sliced = filtered.slice(-limit)
    const session = state ? { ...state.session, capturedCount: state.entries.length } : null

    if (format === 'har') {
      return {
        recording: state?.recording ?? false,
        session,
        totalMatched: filtered.length,
        har: buildHarFromFlowEntries(sliced, session, sanitize)
      }
    }
    if (format === 'entries') {
      return {
        recording: state?.recording ?? false,
        session,
        totalMatched: filtered.length,
        entries: sliced.map((entry) =>
          sanitizeFlowEntryForDump(entry, {
            includeHeaders: options.includeHeaders,
            includeBodies: options.includeBodies,
            maxBodyChars: options.maxBodyChars,
            sanitize
          })
        )
      }
    }
    return {
      recording: state?.recording ?? false,
      session,
      totalMatched: filtered.length,
      endpoints: summarizeFlowEntries(sliced, {
        maxBodyChars: options.maxBodyChars ?? 600,
        sanitize
      })
    }
  }

  handleDebuggerEvent(
    source: chrome.debugger.Debuggee,
    method: string,
    params: Record<string, unknown>,
    sendCmd: SendTargetCmd
  ): void {
    const tabId = source.tabId
    if (tabId === undefined) {
      return
    }
    const state = this.tabs.get(tabId)
    if (!state?.recording) {
      return
    }
    if (method === 'Page.frameNavigated' && !source.sessionId) {
      const frame = bridgeRecord(params.frame)
      if (!frame.parentId && state.session.crossOrigin === 'pause') {
        const nextOrigin = extractOrigin(String(frame.url ?? ''))
        if (nextOrigin && state.session.origin && nextOrigin !== state.session.origin) {
          this.stop(tabId, 'cross_origin_navigation')
        }
      }
      return
    }
    if (method === 'Target.attachedToTarget' && typeof params.sessionId === 'string') {
      const childSource: chrome.debugger.Debuggee = { tabId, sessionId: params.sessionId }
      void sendCmd(
        childSource,
        'Network.enable',
        {
          maxTotalBufferSize: 104857600,
          maxResourceBufferSize: 20971520,
          maxPostDataSize: 20971520
        },
        3_000
      ).catch(() => {})
      return
    }
    if (!method.startsWith('Network.')) {
      return
    }
    handleFlowNetworkEvent(state, source, method, params, sendCmd)
  }
}
