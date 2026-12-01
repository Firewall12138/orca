export {}

declare global {
  var __orcaForeignFrameMonitor: boolean | undefined
}

// Neutralizes foreign chrome-extension:// iframes so Chrome does not force-detach chrome.debugger.
;(() => {
  const hostWindow = globalThis
  if (hostWindow.__orcaForeignFrameMonitor) {
    return
  }
  hostWindow.__orcaForeignFrameMonitor = true

  const ownId = chrome.runtime?.id
  const observedRoots = new WeakSet<Node>()

  function isForeignExtensionSrc(src: string): boolean {
    if (!src || !src.startsWith('chrome-extension://')) {
      return false
    }
    try {
      const host = new URL(src).host
      return host.length > 0 && host !== ownId
    } catch {
      return false
    }
  }

  function neutralize(el: Element): void {
    if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') {
      return
    }
    const attrSrc = (el.getAttribute('src') ?? '').trim()
    const propSrc = el instanceof HTMLIFrameElement ? (el.src ?? '').trim() : ''
    if (!isForeignExtensionSrc(attrSrc) && !isForeignExtensionSrc(propSrc)) {
      return
    }
    if (el instanceof HTMLIFrameElement) {
      if (el.getAttribute('srcdoc') !== '') {
        el.setAttribute('srcdoc', '')
      }
    } else {
      el.setAttribute('src', 'about:blank')
    }
  }

  function getShadowRoot(el: Element): ShadowRoot | null {
    if (!(el instanceof HTMLElement)) {
      return null
    }
    const domApi = chrome.dom
    if (typeof domApi?.openOrClosedShadowRoot === 'function') {
      try {
        return domApi.openOrClosedShadowRoot(el)
      } catch {
        return el.shadowRoot
      }
    }
    return el.shadowRoot
  }

  function scanTree(root: Node): void {
    if (root instanceof Element) {
      neutralize(root)
      const shadow = getShadowRoot(root)
      if (shadow) {
        observeRoot(shadow)
      }
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    let node = walker.nextNode()
    while (node) {
      if (node instanceof Element) {
        neutralize(node)
        const shadow = getShadowRoot(node)
        if (shadow) {
          observeRoot(shadow)
        }
      }
      node = walker.nextNode()
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes' && mutation.target instanceof Element) {
        neutralize(mutation.target)
      }
      for (const added of mutation.addedNodes) {
        if (added instanceof Element) {
          scanTree(added)
        }
      }
    }
  })

  function observeRoot(root: Node): void {
    if (observedRoots.has(root)) {
      return
    }
    observedRoots.add(root)
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src']
    })
    scanTree(root)
  }

  if (document.documentElement) {
    observeRoot(document)
  }
})()
