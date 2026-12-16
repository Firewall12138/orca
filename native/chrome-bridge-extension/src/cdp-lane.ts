import { bridgeRecord } from '../../../src/shared/browser/chrome-bridge/chrome-bridge-values'
import { CdpAxTreeStore, type CdpAxNodeRaw, type NormalizedCdpAxNode } from './cdp-ax-tree'
import { CdpEventBuffers, type ConsoleEntry, type NetworkEntry } from './cdp-events'
import { CdpFlowRecorder, type FlowStartOptions } from './cdp-flow-recorder'
import { dispatchCdpKeyChord } from './cdp-key-map'
import type { PerTabQueue } from './tab-queue'

const RESTRICTED_URL_RE = /^(chrome|chrome-extension|devtools|edge|about|view-source):\/\//i
const EXTENSION_CONFLICT_SUBSTR = 'Cannot access a chrome-extension://'

export type { ConsoleEntry, NetworkEntry }

export class CdpLane {
  private readonly attachedTabs = new Set<number>()
  private readonly blockedTabs = new Set<number>()
  private readonly idleTimers = new Map<number, ReturnType<typeof setTimeout>>()
  private readonly pendingEvals = new Map<number, number>()
  private readonly events = new CdpEventBuffers()
  private readonly axTreeStore = new CdpAxTreeStore()
  readonly flow = new CdpFlowRecorder()
  private idleDetachMs = 20_000

  constructor(private readonly queue: PerTabQueue) {
    chrome.debugger.onDetach.addListener((source) => {
      if (source.tabId !== undefined) {
        this.cleanupTab(source.tabId)
      }
    })
    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (source.tabId !== undefined) {
        const record = bridgeRecord(params)
        this.events.recordEvent(source.tabId, method, record, (tid) => {
          void this.sendRaw(tid, 'Page.handleJavaScriptDialog', { accept: true }, 2_000).catch(
            () => {}
          )
        })
        this.flow.handleDebuggerEvent(source, method, record, (target, m, p, timeoutMs) =>
          this.sendRawTarget(target, m, p ?? {}, timeoutMs ?? 5_000)
        )
      }
    })
  }

  setIdleDetachMs(ms: number): void {
    this.idleDetachMs = Math.max(5_000, Math.min(300_000, ms))
  }

  getAttachedTabIds(): number[] {
    return [...this.attachedTabs]
  }

  getConsoleLogs(tabId: number, limit = 100): ConsoleEntry[] {
    return this.events.getConsoleLogs(tabId, limit)
  }

  getNetworkRequests(tabId: number, limit = 100): NetworkEntry[] {
    return this.events.getNetworkRequests(tabId, limit)
  }

  async startFlowRecording(tabId: number, options: FlowStartOptions = {}) {
    return this.queue.enqueue(tabId, async () => {
      this.clearIdleTimer(tabId)
      await this.ensureAttached(tabId)
      await this.sendRaw(
        tabId,
        'Network.enable',
        {
          maxTotalBufferSize: 104857600,
          maxResourceBufferSize: 20971520,
          maxPostDataSize: 20971520
        },
        4_000
      ).catch(() => {})
      const tab = await chrome.tabs.get(tabId)
      return this.flow.start(tabId, { url: tab.url ?? '', title: tab.title ?? '' }, options)
    })
  }

  stopFlowRecording(tabId: number, reason = 'stopped') {
    const session = this.flow.stop(tabId, reason)
    this.scheduleIdleDetach(tabId)
    return session
  }

  cleanupTab(tabId: number): void {
    this.clearIdleTimer(tabId)
    this.attachedTabs.delete(tabId)
    this.pendingEvals.delete(tabId)
    this.blockedTabs.delete(tabId)
    this.axTreeStore.clearTab(tabId)
    this.flow.cleanupTab(tabId)
  }

  async captureFullAxNodes(tabId: number, maxNodes = 450): Promise<NormalizedCdpAxNode[]> {
    await this.send(tabId, 'Accessibility.enable')
    const ax = await this.send<{ nodes?: CdpAxNodeRaw[] }>(tabId, 'Accessibility.getFullAXTree')
    return this.axTreeStore.build(tabId, ax.nodes ?? [], maxNodes)
  }

  async resolveCdpRefCenter(
    tabId: number,
    refId: string
  ): Promise<{
    x: number
    y: number
    bounds?: { x: number; y: number; width: number; height: number }
  } | null> {
    return this.axTreeStore.resolveCenter(tabId, refId, (method, params) =>
      this.send(tabId, method, params)
    )
  }

  async detachTab(tabId: number): Promise<void> {
    this.clearIdleTimer(tabId)
    if (!this.attachedTabs.has(tabId)) {
      return
    }
    await new Promise<void>((resolve) => {
      chrome.debugger.detach({ tabId }, () => {
        this.attachedTabs.delete(tabId)
        this.pendingEvals.delete(tabId)
        resolve()
      })
    })
  }

  async detachAll(): Promise<void> {
    await Promise.all([...this.attachedTabs].map((tabId) => this.detachTab(tabId)))
  }

  async dispatchKeyChord(tabId: number, chord: string): Promise<void> {
    await dispatchCdpKeyChord((method, params) => this.send(tabId, method, params), chord)
  }

  async send<T = Record<string, unknown>>(
    tabId: number,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000
  ): Promise<T> {
    return this.queue.enqueue(tabId, async () => {
      this.clearIdleTimer(tabId)
      if (this.blockedTabs.has(tabId)) {
        throw new Error('Another browser extension is blocking debugger access on this tab.')
      }
      try {
        await this.ensureAttached(tabId)
        if (method === 'Runtime.evaluate' && params.awaitPromise === true) {
          this.pendingEvals.set(tabId, (this.pendingEvals.get(tabId) ?? 0) + 1)
          try {
            return await this.sendRaw<T>(tabId, method, params, timeoutMs)
          } finally {
            const left = (this.pendingEvals.get(tabId) ?? 1) - 1
            if (left <= 0) {
              this.pendingEvals.delete(tabId)
            } else {
              this.pendingEvals.set(tabId, left)
            }
          }
        }
        return await this.sendInputAware<T>(tabId, method, params, timeoutMs)
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        if (!method.startsWith('Input.') && msg.includes(EXTENSION_CONFLICT_SUBSTR)) {
          await this.injectForeignFrameMonitor(tabId)
          await new Promise((r) => setTimeout(r, 60))
          try {
            await this.ensureAttached(tabId)
            return await this.sendInputAware<T>(tabId, method, params, timeoutMs)
          } catch {
            this.blockedTabs.add(tabId)
          }
        }
        throw error
      } finally {
        this.scheduleIdleDetach(tabId)
      }
    })
  }

  private async sendInputAware<T>(
    tabId: number,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<T> {
    const isInput =
      (method === 'Input.dispatchMouseEvent' &&
        ['mousePressed', 'mouseMoved', 'mouseWheel'].includes(String(params.type))) ||
      (method === 'Input.dispatchKeyEvent' &&
        ['keyDown', 'rawKeyDown', 'char'].includes(String(params.type)))
    if (!isInput) {
      return this.sendRaw<T>(tabId, method, params, timeoutMs)
    }

    // Background Chrome tabs drop synthetic clicks/keys until a compositor surface is primed.
    const hiddenRes = await this.sendRaw<{ result?: { value?: boolean } }>(
      tabId,
      'Runtime.evaluate',
      { expression: 'document.hidden', returnByValue: true },
      1_000
    ).catch(() => ({ result: { value: false } }))

    if (hiddenRes.result?.value === true) {
      const prime = () =>
        this.sendRaw(
          tabId,
          'Page.captureScreenshot',
          { format: 'jpeg', quality: 10, clip: { x: 0, y: 0, width: 8, height: 8, scale: 1 } },
          1_500
        ).catch(() => {})
      if (params.type === 'mousePressed' || method === 'Input.dispatchKeyEvent') {
        await prime()
        return this.sendRaw<T>(tabId, method, params, timeoutMs)
      }
      const [res] = await Promise.all([this.sendRaw<T>(tabId, method, params, timeoutMs), prime()])
      return res
    }
    return this.sendRaw<T>(tabId, method, params, timeoutMs)
  }

  private async ensureAttached(tabId: number): Promise<void> {
    if (this.attachedTabs.has(tabId)) {
      return
    }
    const tab = await chrome.tabs.get(tabId)
    if (RESTRICTED_URL_RE.test(tab.url ?? '')) {
      throw new Error(`Cannot attach debugger to restricted URL: ${tab.url}`)
    }
    if (tab.discarded) {
      await chrome.tabs.reload(tabId)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4_000)
        const listener = (id: number, info: { status?: string }) => {
          if (id === tabId && info.status === 'complete') {
            clearTimeout(timer)
            chrome.tabs.onUpdated.removeListener(listener)
            resolve()
          }
        }
        chrome.tabs.onUpdated.addListener(listener)
      })
    }
    await new Promise<void>((resolve, reject) => {
      chrome.debugger.attach({ tabId }, '1.3', () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
        } else {
          this.attachedTabs.add(tabId)
          resolve()
        }
      })
    })
    await this.injectForeignFrameMonitor(tabId)
    await this.sendRaw(tabId, 'Page.enable', {}, 3_000).catch(() => {})
    await this.sendRaw(tabId, 'Runtime.enable', {}, 3_000).catch(() => {})
    await this.sendRaw(tabId, 'Network.enable', {}, 3_000).catch(() => {})
    // Auto-attach OOPIF cross-origin frames so embedded enterprise panels remain reachable.
    await this.sendRaw(
      tabId,
      'Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
      3_000
    ).catch(() => {})
  }

  private async injectForeignFrameMonitor(tabId: number): Promise<void> {
    await chrome.scripting
      .executeScript({
        target: { tabId, allFrames: true },
        files: ['foreign-frame-monitor.js'],
        injectImmediately: true
      })
      .catch(() => {})
  }

  private sendRaw<T>(
    tabId: number,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<T> {
    return this.sendRawTarget<T>({ tabId }, method, params, timeoutMs)
  }

  private sendRawTarget<T>(
    source: chrome.debugger.Debuggee,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`CDP command timed out: ${method} on tab ${source.tabId ?? 'unknown'}`))
      }, timeoutMs)
      chrome.debugger.sendCommand(source, method, params, (res) => {
        clearTimeout(timer)
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
        } else {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Callers pair the CDP method with its protocol result type.
          resolve((res ?? {}) as T)
        }
      })
    })
  }

  private scheduleIdleDetach(tabId: number): void {
    this.clearIdleTimer(tabId)
    if ((this.pendingEvals.get(tabId) ?? 0) > 0 || this.flow.isRecording(tabId)) {
      return
    }
    const timer = setTimeout(() => {
      this.idleTimers.delete(tabId)
      if ((this.pendingEvals.get(tabId) ?? 0) === 0 && !this.flow.isRecording(tabId)) {
        void this.detachTab(tabId)
      }
    }, this.idleDetachMs)
    this.idleTimers.set(tabId, timer)
  }

  private clearIdleTimer(tabId: number): void {
    const existing = this.idleTimers.get(tabId)
    if (existing) {
      clearTimeout(existing)
      this.idleTimers.delete(tabId)
    }
  }
}
