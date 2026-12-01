// Lightweight page kernel injected on demand via chrome.scripting (no debugger yellow bar).
import { extractArticleText, waitForDomSettled } from './page-agent-content'
import {
  collectDomElements,
  getAccessibleName,
  getControlValue,
  inferElementRole,
  isElementInteractive,
  isElementVisible,
  isSensitiveInput,
  queryMatchingElements,
  type LocatorQuery
} from './page-agent-dom'

type AxNodePayload = {
  refId: string
  role: string
  name: string
  value?: string
  depth: number
  focused: boolean
  disabled: boolean
  checked?: boolean
  bounds?: { x: number; y: number; width: number; height: number }
}

type PageKernel = {
  snapshot: (options?: { interactiveOnly?: boolean; maxNodes?: number }) => {
    title: string
    url: string
    viewportWidth: number
    viewportHeight: number
    nodes: AxNodePayload[]
  }
  resolveRef: (refId: string) => {
    found: boolean
    reason?: string
    x?: number
    y?: number
    bounds?: { x: number; y: number; width: number; height: number }
    tag?: string
    disabled?: boolean
  }
  actRef: (
    refId: string,
    action: 'click' | 'fill' | 'focus' | 'scroll' | 'read',
    payload?: { value?: string; direction?: string; pages?: number }
  ) => { ok: boolean; error?: string; x?: number; y?: number; text?: string }
  locate: (query: LocatorQuery) => {
    found: boolean
    count: number
    refId?: string
    x?: number
    y?: number
    text?: string
    visible?: boolean
    disabled?: boolean
  }
  readArticle: () => { title: string; url: string; text: string }
  settleDom: () => Promise<void>
}

declare global {
  var __orcaPageKernel: PageKernel | undefined
}

;(() => {
  const g = globalThis
  if (g.__orcaPageKernel) {
    return
  }

  let refSeq = 0
  const refToWeakEl = new Map<string, WeakRef<Element>>()
  const elToRef = new WeakMap<Element, string>()

  function getOrAssignRef(el: Element): string {
    const existing = elToRef.get(el)
    if (existing) {
      return existing
    }
    const id = `e${++refSeq}`
    elToRef.set(el, id)
    refToWeakEl.set(id, new WeakRef(el))
    return id
  }

  function resolveElement(refId: string): { el?: Element; reason?: string } {
    const clean = refId.replace(/^@/, '')
    const weak = refToWeakEl.get(clean)
    if (!weak) {
      return { reason: `Unknown element ref ${refId}; capture a fresh snapshot.` }
    }
    const el = weak.deref()
    if (!el) {
      refToWeakEl.delete(clean)
      return { reason: `Element ref ${refId} was garbage collected; capture a fresh snapshot.` }
    }
    if (!el.isConnected) {
      return {
        reason: `Element ref ${refId} is no longer in the document; capture a fresh snapshot.`
      }
    }
    return { el }
  }

  function centerPoint(el: Element): { x: number; y: number } {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const rect = el.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  }

  g.__orcaPageKernel = {
    snapshot(options = {}) {
      const interactiveOnly = options.interactiveOnly !== false
      const maxNodes = options.maxNodes ?? 450
      const collected: { el: Element; depth: number }[] = []
      collectDomElements(document, collected, 0)
      const nodes: AxNodePayload[] = []
      const activeEl = document.activeElement

      for (const item of collected) {
        if (nodes.length >= maxNodes) {
          break
        }
        const { el, depth } = item
        if (!isElementVisible(el)) {
          continue
        }
        const role = inferElementRole(el)
        const interactive = isElementInteractive(el, role)
        const name = getAccessibleName(el)
        if (interactiveOnly && !interactive && role !== 'heading' && role !== 'dialog') {
          continue
        }
        if (role === 'generic' && !interactive && !name) {
          continue
        }
        const rect = el.getBoundingClientRect()
        const checked =
          el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
            ? el.checked
            : el.getAttribute('aria-checked') === 'true'
              ? true
              : el.getAttribute('aria-checked') === 'false'
                ? false
                : undefined
        nodes.push({
          refId: getOrAssignRef(el),
          role,
          name,
          value: getControlValue(el),
          depth: Math.min(depth, 10),
          focused: el === activeEl,
          disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
          checked,
          bounds: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          }
        })
      }

      return {
        title: document.title,
        url: location.href,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        nodes
      }
    },

    resolveRef(refId) {
      const { el, reason } = resolveElement(refId)
      if (!el) {
        return { found: false, reason }
      }
      const pt = centerPoint(el)
      const rect = el.getBoundingClientRect()
      return {
        found: true,
        x: pt.x,
        y: pt.y,
        bounds: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        },
        tag: el.tagName.toLowerCase(),
        disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true'
      }
    },

    actRef(refId, action, payload) {
      const { el, reason } = resolveElement(refId)
      if (!el) {
        return { ok: false, error: reason }
      }
      const pt = centerPoint(el)
      if (action === 'read') {
        const text =
          el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
            ? isSensitiveInput(el)
              ? '[redacted]'
              : el.value
            : ((el instanceof HTMLElement ? el.innerText : el.textContent) ?? '')
        return { ok: true, x: pt.x, y: pt.y, text }
      }
      if (action === 'focus' && el instanceof HTMLElement) {
        el.focus()
        return { ok: true, x: pt.x, y: pt.y }
      }
      if (action === 'scroll') {
        const delta = Math.round((payload?.pages ?? 1) * window.innerHeight * 0.8)
        const dir = payload?.direction ?? 'down'
        const dy = dir === 'up' ? -delta : dir === 'down' ? delta : 0
        const dx = dir === 'left' ? -delta : dir === 'right' ? delta : 0
        if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight) {
          el.scrollBy({ left: dx, top: dy, behavior: 'instant' })
        } else {
          window.scrollBy({ left: dx, top: dy, behavior: 'instant' })
        }
        return { ok: true, x: pt.x, y: pt.y }
      }
      if (action === 'fill') {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.focus()
          const proto =
            el instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
          if (setter) {
            setter.call(el, payload?.value ?? '')
          } else {
            el.value = payload?.value ?? ''
          }
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
          return { ok: true, x: pt.x, y: pt.y }
        }
        if (el instanceof HTMLSelectElement) {
          el.value = payload?.value ?? ''
          el.dispatchEvent(new Event('change', { bubbles: true }))
          return { ok: true, x: pt.x, y: pt.y }
        }
        return { ok: false, error: `Element ${refId} is not fillable via light lane` }
      }
      if (action === 'click' && el instanceof HTMLElement) {
        el.click()
        return { ok: true, x: pt.x, y: pt.y }
      }
      return { ok: false, error: `Unsupported light action ${action}` }
    },

    locate(query) {
      const pool = queryMatchingElements(query)
      const target = pool[query.nth ?? 0]
      if (!target) {
        return { found: false, count: pool.length }
      }
      const refId = getOrAssignRef(target)
      const pt = centerPoint(target)
      return {
        found: true,
        count: pool.length,
        refId,
        x: pt.x,
        y: pt.y,
        text: getAccessibleName(target),
        visible: isElementVisible(target),
        disabled: target.matches(':disabled') || target.getAttribute('aria-disabled') === 'true'
      }
    },

    readArticle() {
      return extractArticleText()
    },

    settleDom() {
      return waitForDomSettled()
    }
  }
})()
