import type {
  AgentCatalogItem,
  AgentModelChoice,
  EngineSelection,
  OrchestrationBoardState
} from './orchestration-board-types'

export type RawEngineHint = {
  agent?: string | null
  model?: string | null
  effort?: string | null
  contextSize?: string | null
}

const AGENT_ALIASES: readonly (readonly [string, RegExp])[] = [
  ['codex', /\bcodex\b/i],
  ['trae', /\btrae(?:cli|-cli)?\b/i],
  ['cursor', /\bcursor\b/i],
  ['claude', /\bclaude(?:[-_\s]?code)?\b/i],
  ['gemini', /\bgemini(?:[-_\s]?cli)?\b/i]
]
const EFFORT_ALIASES: readonly (readonly [string, RegExp])[] = [
  ['xhigh', /\b(?:xhigh|extra[-_\s]?high)\b|超高/i],
  ['ultra', /\bultra\b/i],
  ['max', /\bmax\b|最高|最大/i],
  ['high', /\bhigh\b|高思考|高档/i],
  ['medium', /\b(?:medium|med)\b|中思考|中等/i],
  ['low', /\blow\b|低思考|轻量/i],
  ['minimal', /\bminimal\b/i],
  ['none', /\bnone\b/i]
]
const splitParts = (text: string, sep: RegExp): string[] =>
  text
    .split(sep)
    .map((p) => p.trim())
    .filter(Boolean)

const SELECTION_CUE_RE =
  /(?:使用|选用|选一个|选个|改用|切到|切换|换成|指定|派给|跑在|走|用|use|using|with|via|prefer)/i
const NEGATION_RE = /(?:不要|别用|不用|排除|禁止|避免|不要用|不要到|别选|not|don't|avoid|without)/i
const CURSOR_TECH_NOUN_RE =
  /\bcursor\b\s*(?:分页|翻页|游标|指针|光标|样式|属性|token|id|param|query)/i

const compactToken = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/^llmbox\//, '')
    .replace(/[^a-z0-9]+/g, '')

const modelWords = (raw: string): string[] =>
  raw
    .toLowerCase()
    .replace(/^llmbox\//, '')
    .split(/[^a-z0-9.]+/)
    .filter(Boolean)

function orderedAvailableAgents(state: OrchestrationBoardState): AgentCatalogItem[] {
  const favIndex = new Map((state.agentPreferences?.favorites ?? []).map((id, idx) => [id, idx]))
  return state.agentCatalog
    .filter((item) => item.available && item.models.length > 0)
    .sort((a, b) => (favIndex.get(a.id) ?? 999) - (favIndex.get(b.id) ?? 999))
}

const normalizeAgentId = (
  raw: string | null | undefined,
  catalog: readonly AgentCatalogItem[]
): AgentCatalogItem | null => {
  const trimmed = raw?.trim().toLowerCase()
  if (!trimmed) {
    return null
  }
  const alias = AGENT_ALIASES.find(([, re]) => re.test(trimmed))?.[0]
  return (
    catalog.find(
      (item) => item.id.toLowerCase() === trimmed || item.label.toLowerCase() === trimmed
    ) ?? (alias ? (catalog.find((item) => item.id.toLowerCase() === alias) ?? null) : null)
  )
}

const pickFallbackModel = (
  agent: AgentCatalogItem,
  excluded?: ReadonlySet<string>
): AgentModelChoice | undefined =>
  agent.models.find(
    (m) => !excluded?.has(compactToken(m.id)) && /gemini-4-neon|glm-5\.4/i.test(m.id)
  ) ??
  agent.models.find((m) => !excluded?.has(compactToken(m.id))) ??
  agent.models[0]

function scoreModelMatch(query: string, choice: AgentModelChoice): number {
  const qRaw = query.trim().toLowerCase()
  const [idLower, labelLower] = [choice.id.toLowerCase(), choice.label.toLowerCase()]
  const [qC, idC, labelC] = [
    compactToken(qRaw),
    compactToken(choice.id),
    compactToken(choice.label)
  ]
  const qWords = modelWords(qRaw)
  const cWords = new Set([...modelWords(choice.id), ...modelWords(choice.label)])
  return !qRaw
    ? 0
    : idLower === qRaw || labelLower === qRaw || idLower.replace(/^llmbox\//, '') === qRaw
      ? 100
      : qC.length >= 3 && (idC === qC || labelC === qC)
        ? 95
        : qC.length >= 4 && (idC.includes(qC) || labelC.includes(qC))
          ? 80
          : qWords.length > 0 && qWords.every((w) => cWords.has(w))
            ? 75 + Math.min(15, qWords.length * 4)
            : 0
}

const buildSelection = (
  agent: AgentCatalogItem,
  choice: AgentModelChoice,
  effort?: string | null,
  context?: string | null
): EngineSelection => {
  const q = context?.trim().toLowerCase()
  const contextSize = q
    ? choice.contextSizes?.find(
        (opt) => opt.value.toLowerCase() === q || opt.label.toLowerCase() === q
      )?.value
    : undefined
  return {
    agent: agent.id,
    model: choice.id,
    effort: pickEffort(choice, effort),
    ...(contextSize ? { contextSize } : {})
  }
}

function pickEffort(choice: AgentModelChoice, rawEffort: string | null | undefined): string {
  const { efforts, defaultEffort } = choice
  const cleaned = rawEffort?.trim().toLowerCase() ?? ''
  const matched =
    efforts.find((e) => e.toLowerCase() === cleaned) ??
    (cleaned === 'xhigh' && efforts.includes('extra-high')
      ? 'extra-high'
      : cleaned === 'extra-high' && efforts.includes('xhigh')
        ? 'xhigh'
        : undefined)
  return matched ?? defaultEffort ?? efforts[0] ?? ''
}

/** Canonicalize a structured engine hint against available catalog agents and models. */
export function resolveCatalogEngine(
  state: OrchestrationBoardState,
  hint: RawEngineHint | null | undefined
): EngineSelection | null {
  if (!hint || (!hint.agent?.trim() && !hint.model?.trim())) {
    return null
  }
  const available = orderedAvailableAgents(state)
  const requestedAgent = normalizeAgentId(hint.agent, available)
  const candidates = requestedAgent ? [requestedAgent] : available
  const modelQuery = hint.model?.trim() ?? ''
  let best: { agent: AgentCatalogItem; choice: AgentModelChoice; score: number } | null = null
  for (const agent of candidates) {
    if (modelQuery) {
      for (const choice of agent.models) {
        const score = scoreModelMatch(modelQuery, choice)
        if (score > (best?.score ?? 0)) {
          best = { agent, choice, score }
        }
      }
    } else if (!best) {
      const preferred = pickFallbackModel(agent)
      if (preferred) {
        best = { agent, choice: preferred, score: 50 }
      }
    }
  }
  return best ? buildSelection(best.agent, best.choice, hint.effort, hint.contextSize) : null
}

const findExcludedModelCompacts = (
  clauses: readonly string[],
  catalog: readonly AgentCatalogItem[]
) =>
  new Set(
    clauses
      .filter((c) => NEGATION_RE.test(c))
      .flatMap((clause) => {
        const clauseC = compactToken(clause)
        return catalog
          .flatMap((agent) => agent.models)
          .filter((m) => {
            const [idC, labelC] = [compactToken(m.id), compactToken(m.label)]
            return (
              (idC.length >= 5 && clauseC.includes(idC)) ||
              (labelC.length >= 5 && clauseC.includes(labelC)) ||
              (/astra/i.test(clause) && /astra/i.test(m.id))
            )
          })
          .map((m) => compactToken(m.id))
      })
  )

const isStandaloneAgentDirective = (text: string, agentId: string): boolean =>
  !(agentId === 'cursor' && CURSOR_TECH_NOUN_RE.test(text)) &&
  new RegExp(
    `(?:使用|选用|选一个|选个|改用|切到|切换|换成|指定|派给|跑在|用|use|using|with)\\s*${agentId === 'trae' ? 'trae(?:cli|-cli)?' : agentId}(?:\\s*(?:agent|模型|来|去|跑|执行|处理|写|做|吧|派|的|$))`,
    'i'
  ).test(text)

/** Deterministically extract an explicit user agent/model/effort instruction from task text. */
export function parseExplicitEngineFromText(
  text: string,
  state: OrchestrationBoardState
): EngineSelection | null {
  const available = text.trim() ? orderedAvailableAgents(state) : []
  if (!available.length) {
    return null
  }
  const sentences = splitParts(text, /[\n。！？；;]+/)
  const excluded = findExcludedModelCompacts(
    sentences.flatMap((s) => splitParts(s, /[，,]+/)),
    available
  )
  for (const sentence of sentences) {
    const positivePart = splitParts(sentence, /[，,]+/)
      .filter((p) => !NEGATION_RE.test(p))
      .join(' ')
    if (!positivePart || !SELECTION_CUE_RE.test(positivePart)) {
      continue
    }
    const positiveC = compactToken(positivePart)
    const matchedAgent =
      AGENT_ALIASES.map(([canonical, re]) =>
        re.test(positivePart) && !(canonical === 'cursor' && CURSOR_TECH_NOUN_RE.test(positivePart))
          ? (available.find((item) => item.id.toLowerCase() === canonical) ?? null)
          : null
      ).find(Boolean) ?? null
    let best: { agent: AgentCatalogItem; choice: AgentModelChoice; score: number } | null = null
    for (const agent of matchedAgent ? [matchedAgent] : available) {
      for (const choice of agent.models) {
        const [idC, labelC] = [compactToken(choice.id), compactToken(choice.label)]
        if (excluded.has(idC)) {
          continue
        }
        const words = modelWords(choice.id).filter((w) => w.length >= 2)
        const aliasHit =
          matchedAgent &&
          ((/\bgemini\b/i.test(positivePart) && /gemini-4-neon/i.test(choice.id)) ||
            (/\bglm\b/i.test(positivePart) && /glm-5\.4/i.test(choice.id)))
        const score =
          idC.length >= 4 && positiveC.includes(idC)
            ? 100 + idC.length
            : labelC.length >= 4 && positiveC.includes(labelC)
              ? 95 + labelC.length
              : words.length >= 2 && words.every((w) => positiveC.includes(compactToken(w)))
                ? 80 + words.join('').length
                : aliasHit
                  ? 70
                  : 0
        if (score > (best?.score ?? 0)) {
          best = { agent, choice, score }
        }
      }
    }
    if (!best && (!matchedAgent || !isStandaloneAgentDirective(positivePart, matchedAgent.id))) {
      continue
    }
    const chosenAgent = best?.agent ?? matchedAgent!
    const chosenModel = best?.choice ?? pickFallbackModel(chosenAgent, excluded)
    if (!chosenModel) {
      continue
    }
    return buildSelection(
      chosenAgent,
      chosenModel,
      EFFORT_ALIASES.find(([, re]) => re.test(positivePart))?.[0],
      positivePart.match(/\b(1m|200k|256k|272k|300k|475k|500k|800k)\b/i)?.[1]
    )
  }
  return null
}

/** Resolve final engine preference: explicit user text directive wins, then LLM/Miku hint. */
export function resolveRequestedEngineForDispatch(
  state: OrchestrationBoardState,
  text: string,
  llmHint?: RawEngineHint | null
): EngineSelection | null {
  const explicit = parseExplicitEngineFromText(text, state)
  const fromLlm = resolveCatalogEngine(state, llmHint)
  if (!explicit) {
    return fromLlm
  }
  const same = Boolean(
    fromLlm && fromLlm.agent === explicit.agent && fromLlm.model === explicit.model
  )
  const ctx = same ? (explicit.contextSize ?? fromLlm?.contextSize) : explicit.contextSize
  return {
    ...explicit,
    effort: explicit.effort || (same ? (fromLlm?.effort ?? '') : ''),
    ...(ctx ? { contextSize: ctx } : {})
  }
}

/** Compact catalog summary injected into Miku / StrongTriage prompts so LLM emits exact IDs. */
export function formatAvailableEngineCatalogHint(state: OrchestrationBoardState): string {
  const favs = new Set(state.agentPreferences?.favorites ?? [])
  const available = orderedAvailableAgents(state)
  const picked = favs.size > 0 ? available.filter((a) => favs.has(a.id)) : available.slice(0, 4)
  return (picked.length > 0 ? picked : available.slice(0, 4))
    .map(
      (agent) =>
        `- ${agent.id}: ${agent.models
          .slice(0, 10)
          .map((m) => (m.efforts.length ? `${m.id}[${m.efforts.join('/')}]` : m.id))
          .join(', ')}`
    )
    .join('\n')
}
