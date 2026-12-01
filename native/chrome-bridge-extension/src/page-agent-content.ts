export function extractArticleText(): { title: string; url: string; text: string } {
  const root =
    document.querySelector('main, article, [role="main"]') ??
    document.body ??
    document.documentElement
  const clone = root.cloneNode(true)
  if (!(clone instanceof Element)) {
    throw new Error('Could not clone the article element')
  }
  for (const sel of ['script', 'style', 'noscript', 'nav', 'header', 'footer', 'aside', 'svg']) {
    for (const node of clone.querySelectorAll(sel)) {
      node.remove()
    }
  }
  const rawText = (clone.innerText || clone.textContent || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
  return {
    title: document.title,
    url: location.href,
    text: rawText.slice(0, 24_000)
  }
}

export function waitForDomSettled(quietMs = 80, maxMs = 420): Promise<void> {
  return new Promise((resolve) => {
    let quietTimer: ReturnType<typeof setTimeout> | null = null
    let settled = false
    const done = () => {
      if (settled) {
        return
      }
      settled = true
      observer.disconnect()
      if (quietTimer) {
        clearTimeout(quietTimer)
      }
      clearTimeout(capTimer)
      resolve()
    }
    const resetQuiet = () => {
      if (quietTimer) {
        clearTimeout(quietTimer)
      }
      quietTimer = setTimeout(done, quietMs)
    }
    const observer = new MutationObserver(resetQuiet)
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    }
    const capTimer = setTimeout(done, maxMs)
    resetQuiet()
  })
}
