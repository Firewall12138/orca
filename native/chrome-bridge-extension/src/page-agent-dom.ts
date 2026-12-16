const SENSITIVE_AUTOCOMPLETE = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year'
])

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'slider',
  'spinbutton'
])

export function inferElementRole(el: Element): string {
  const explicit = el.getAttribute('role')?.trim().toLowerCase()
  if (explicit) {
    return explicit
  }
  const tag = el.tagName.toLowerCase()
  if (tag === 'a' && el.hasAttribute('href')) {
    return 'link'
  }
  if (tag === 'button') {
    return 'button'
  }
  if (tag === 'select') {
    return 'combobox'
  }
  if (tag === 'textarea') {
    return 'textbox'
  }
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase()
    if (type === 'checkbox') {
      return 'checkbox'
    }
    if (type === 'radio') {
      return 'radio'
    }
    if (type === 'submit' || type === 'button' || type === 'reset') {
      return 'button'
    }
    if (type === 'search') {
      return 'searchbox'
    }
    if (type === 'range') {
      return 'slider'
    }
    return 'textbox'
  }
  if (/^h[1-6]$/.test(tag)) {
    return 'heading'
  }
  if (tag === 'img') {
    return 'img'
  }
  if (tag === 'nav') {
    return 'navigation'
  }
  if (tag === 'main') {
    return 'main'
  }
  if (tag === 'form') {
    return 'form'
  }
  if (tag === 'dialog') {
    return 'dialog'
  }
  if (tag === 'li') {
    return 'listitem'
  }
  if (el instanceof HTMLElement && el.isContentEditable) {
    return 'textbox'
  }
  return 'generic'
}

export function isElementVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) {
    return false
  }
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false
  }
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

export function isSensitiveInput(el: Element): boolean {
  if (!(el instanceof HTMLInputElement)) {
    return false
  }
  const type = el.type.toLowerCase()
  if (type === 'password' || type === 'hidden') {
    return true
  }
  const ac = (el.getAttribute('autocomplete') ?? '').toLowerCase()
  return SENSITIVE_AUTOCOMPLETE.has(ac)
}

export function getAccessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim()
  if (ariaLabel) {
    return ariaLabel
  }
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const joined = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ')
    if (joined) {
      return joined
    }
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
      const labelText = label?.textContent?.trim()
      if (labelText) {
        return labelText
      }
    }
    if (el.placeholder) {
      return el.placeholder.trim()
    }
  }
  const title = el.getAttribute('title')?.trim()
  if (title) {
    return title
  }
  const alt = el.getAttribute('alt')?.trim()
  if (alt) {
    return alt
  }
  const text = (el instanceof HTMLElement ? el.innerText : el.textContent)?.trim() ?? ''
  return text.replace(/\s+/g, ' ').slice(0, 140)
}

export function getControlValue(el: Element): string | undefined {
  if (isSensitiveInput(el)) {
    return '[redacted]'
  }
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    return el.value.slice(0, 140)
  }
  return undefined
}

export function isElementInteractive(el: Element, role: string): boolean {
  if (INTERACTIVE_ROLES.has(role)) {
    return true
  }
  if (el instanceof HTMLElement && (el.onclick || el.tabIndex >= 0)) {
    return true
  }
  return el instanceof HTMLElement && window.getComputedStyle(el).cursor === 'pointer'
}

export function collectDomElements(
  root: Document | ShadowRoot,
  out: { el: Element; depth: number }[],
  depth: number
): void {
  const children = root instanceof Document ? (root.body ? [root.body] : []) : [...root.children]
  const stack: { el: Element; depth: number }[] = children.toReversed().map((el) => ({ el, depth }))
  while (stack.length > 0 && out.length < 4000) {
    const current = stack.pop()!
    const el = current.el
    if (el.id === 'orca-bridge-overlay-root') {
      continue
    }
    out.push(current)
    const nextDepth = current.depth + 1
    if (el instanceof HTMLElement && el.shadowRoot) {
      const shadowChildren = [...el.shadowRoot.children]
      for (let i = shadowChildren.length - 1; i >= 0; i--) {
        stack.push({ el: shadowChildren[i], depth: nextDepth })
      }
    }
    const kids = el.children
    for (let i = kids.length - 1; i >= 0; i--) {
      stack.push({ el: kids[i], depth: nextDepth })
    }
  }
}

export type SerializedTextMatcher = string | { regex: string; flags?: string }

export function matchText(actual: unknown, expected: unknown, exact?: boolean): boolean {
  const actualStr = typeof actual === 'string' ? actual : String(actual ?? '')
  if (expected == null) {
    return false
  }
  if (expected instanceof RegExp) {
    const flags = expected.flags.replace(/[gy]/g, '')
    return new RegExp(expected.source, flags).test(actualStr)
  }
  if (typeof expected === 'object' && typeof (expected as { regex?: unknown }).regex === 'string') {
    const rawFlags = (expected as { flags?: unknown }).flags
    const flags = typeof rawFlags === 'string' ? rawFlags.replace(/[gy]/g, '') : ''
    try {
      return new RegExp((expected as { regex: string }).regex, flags).test(actualStr)
    } catch {
      return false
    }
  }
  if (
    typeof expected !== 'string' &&
    typeof expected !== 'number' &&
    typeof expected !== 'boolean'
  ) {
    return false
  }
  const expectedStr = String(expected)
  if (exact) {
    return actualStr.trim() === expectedStr.trim()
  }
  return actualStr.toLowerCase().includes(expectedStr.toLowerCase())
}

export type LocatorQuery = {
  kind: 'css' | 'role' | 'text' | 'label' | 'placeholder'
  value: SerializedTextMatcher
  name?: SerializedTextMatcher
  exact?: boolean
  nth?: number
  frameSelector?: string
}

export function queryMatchingElements(query: LocatorQuery): Element[] {
  let targetDoc: Document = document
  if (query.frameSelector) {
    const iframe = document.querySelector(query.frameSelector)
    if (iframe instanceof HTMLIFrameElement && iframe.contentDocument) {
      targetDoc = iframe.contentDocument
    } else {
      return []
    }
  }
  if (query.kind === 'css') {
    if (typeof query.value !== 'string' || !query.value.trim()) {
      return []
    }
    const raw = [...targetDoc.querySelectorAll(query.value)]
    const vis = raw.filter(isElementVisible)
    return vis.length > 0 ? vis : raw
  }
  const all: { el: Element; depth: number }[] = []
  collectDomElements(targetDoc, all, 0)
  const matches: Element[] = []
  const targetRole = typeof query.value === 'string' ? query.value.toLowerCase() : ''
  for (const { el } of all) {
    if (!isElementVisible(el)) {
      continue
    }
    if (query.kind === 'role') {
      if (!targetRole || inferElementRole(el) !== targetRole) {
        continue
      }
      if (query.name !== undefined && !matchText(getAccessibleName(el), query.name, query.exact)) {
        continue
      }
      matches.push(el)
    } else if (query.kind === 'text') {
      if (matchText(getAccessibleName(el), query.value, query.exact)) {
        matches.push(el)
      }
    } else if (query.kind === 'placeholder') {
      const ph = el.getAttribute('placeholder') ?? ''
      if (ph && matchText(ph, query.value, query.exact)) {
        matches.push(el)
      }
    } else if (
      query.kind === 'label' &&
      matchText(getAccessibleName(el), query.value, query.exact)
    ) {
      matches.push(el)
    }
  }
  return matches
}
