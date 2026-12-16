const SIMPLIFIED_ZH_TECH_PROMPT =
  '以下是简体中文与英文技术术语混合的研发口述，请准确输出简体中文、标点与英文术语：Orca, Miku, GUMI, API, UI, bug, PR, MR, QA, worktree, tab, BITS, PPE, TCC, POI, SQL, RPC, JSON。'

function isChineseLocale(locale?: string): boolean {
  try {
    const resolved = locale ?? Intl.DateTimeFormat().resolvedOptions().locale
    return /^zh\b/i.test(resolved)
  } catch {
    return false
  }
}

/**
 * Builds a Whisper context_prompt that anchors Simplified Chinese + bilingual engineering terms
 * while placing user vocabulary at the tail (where Whisper keeps highest attention weight).
 */
export function buildSttContextPrompt(
  language: string | undefined,
  vocabulary: readonly string[],
  systemLocale?: string
): string | undefined {
  const useZhAnchor =
    language?.toLowerCase().startsWith('zh') || (!language && isChineseLocale(systemLocale))
  const userTail = vocabulary.length > 0 ? `${vocabulary.toReversed().join(', ')}.` : ''
  if (useZhAnchor) {
    return userTail ? `${SIMPLIFIED_ZH_TECH_PROMPT} ${userTail}` : SIMPLIFIED_ZH_TECH_PROMPT
  }
  return userTail || undefined
}
