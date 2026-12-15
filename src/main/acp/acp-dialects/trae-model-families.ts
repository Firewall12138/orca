import type { AgentSessionOptionChoice } from '../../../shared/agent-session/agent-session-wire'
import type { ModelInfo } from '../generated/acp-protocol.generated'
import type {
  AcpAdvertisedEfforts,
  AcpListedModelChoice,
  AcpModelContextSizes,
  AcpModelVariantFamilies
} from './acp-dialect'

export const TRAE_REASONING_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
] as const

export type TraeReasoningLevel = (typeof TRAE_REASONING_LEVELS)[number]

const EFFORT_SET: ReadonlySet<string> = new Set(TRAE_REASONING_LEVELS)

const EFFORT_LABELS: Readonly<Record<TraeReasoningLevel, string>> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max'
}

export type ParsedTraeModelId = {
  base: string
  contextSize: 'standard' | 'max'
  effort?: TraeReasoningLevel
}

/** Splits TRAE ACP's `<base>[/max][/<effort>]` composite model IDs cleanly without ambiguity. */
export function parseTraeCompositeModelId(rawId: string): ParsedTraeModelId {
  const parts = rawId.split('/')
  if (parts.length >= 3) {
    const last = (parts.at(-1) ?? '').toLowerCase()
    const prev = (parts.at(-2) ?? '').toLowerCase()
    if (prev === 'max' && EFFORT_SET.has(last)) {
      return {
        base: parts.slice(0, -2).join('/'),
        contextSize: 'max',
        effort: last as TraeReasoningLevel
      }
    }
  }
  if (parts.length >= 2) {
    const last = (parts.at(-1) ?? '').toLowerCase()
    if (EFFORT_SET.has(last)) {
      return {
        base: parts.slice(0, -1).join('/'),
        contextSize: 'standard',
        effort: last as TraeReasoningLevel
      }
    }
  }
  return { base: rawId, contextSize: 'standard' }
}

function stripTraeLabelSuffix(label: string): string {
  return label.replace(/\s*\([^()]+\)$/, '').trim() || label
}

function formatWindowTokens(tokens?: number): string {
  if (!tokens || tokens <= 0) {
    return 'Standard'
  }
  return tokens >= 1_000_000
    ? `${Math.round(tokens / 100_000) / 10}M`
    : `${Math.round(tokens / 1000)}K`
}

function extractTraeMeta(model: ModelInfo): {
  contextWindow?: number
  maxContextWindow?: number
} | null {
  const trae = ((model as { _meta?: Record<string, unknown> })._meta ?? {}).trae
  if (!trae || typeof trae !== 'object') {
    return null
  }
  const rec = trae as Record<string, unknown>
  return {
    ...(typeof rec.contextWindow === 'number' ? { contextWindow: rec.contextWindow } : {}),
    ...(typeof rec.maxContextWindow === 'number' ? { maxContextWindow: rec.maxContextWindow } : {})
  }
}

/** Maps a requested effort to the nearest supported level on a TRAE model family. */
export function clampTraeEffort(
  requested: string | undefined,
  supported: readonly string[]
): string | undefined {
  if (supported.length === 0) {
    return undefined
  }
  const normalized = requested?.toLowerCase()
  if (normalized && supported.includes(normalized)) {
    return normalized
  }
  // Cross-family & cross-agent mapping (e.g. Codex ultra -> max/xhigh, GLM max <-> GPT xhigh).
  const rank = (level: string): number => {
    if (level === 'ultra') {
      return TRAE_REASONING_LEVELS.length
    }
    return TRAE_REASONING_LEVELS.indexOf(level as TraeReasoningLevel)
  }
  if (normalized) {
    const targetRank = rank(normalized)
    if (targetRank !== -1) {
      let best = supported[0]
      let bestDist = Number.POSITIVE_INFINITY
      for (const candidate of supported) {
        const dist = Math.abs(rank(candidate) - targetRank)
        if (dist < bestDist || (dist === bestDist && rank(candidate) > rank(best))) {
          best = candidate
          bestDist = dist
        }
      }
      return best
    }
  }
  return supported.includes('high') ? 'high' : supported.at(-1)
}

function collectFamilyVariants(
  family: string,
  rawModels: readonly AcpListedModelChoice[]
): { id: string; parsed: ParsedTraeModelId }[] {
  return rawModels.flatMap((model) => {
    const parsed = parseTraeCompositeModelId(model.id)
    return parsed.base.toLowerCase() === family.toLowerCase() ? [{ id: model.id, parsed }] : []
  })
}

function effortsForVariants(
  variants: readonly { parsed: ParsedTraeModelId }[]
): AcpAdvertisedEfforts | undefined {
  const found = new Set<TraeReasoningLevel>()
  for (const { parsed } of variants) {
    if (parsed.effort) {
      found.add(parsed.effort)
    }
  }
  if (found.size === 0) {
    return undefined
  }
  const ordered: AgentSessionOptionChoice[] = TRAE_REASONING_LEVELS.flatMap((value) =>
    found.has(value) ? [{ value, label: EFFORT_LABELS[value] }] : []
  )
  return {
    efforts: ordered,
    defaultEffort: ordered.some((e) => e.value === 'high') ? 'high' : ordered[0]?.value,
    levelVariants: true
  }
}

export function traeContextSizesByFamily(
  availableModels: readonly ModelInfo[]
): ReadonlyMap<string, AcpModelContextSizes> {
  const byBase = new Map<
    string,
    { hasMaxVariant: boolean; contextWindow?: number; maxContextWindow?: number }
  >()
  for (const model of availableModels) {
    const parsed = parseTraeCompositeModelId(model.modelId)
    const meta = extractTraeMeta(model)
    const cur = byBase.get(parsed.base) ?? { hasMaxVariant: false }
    if (parsed.contextSize === 'max') {
      cur.hasMaxVariant = true
    }
    if (meta?.contextWindow && !cur.contextWindow) {
      cur.contextWindow = meta.contextWindow
    }
    if (meta?.maxContextWindow && !cur.maxContextWindow) {
      cur.maxContextWindow = meta.maxContextWindow
    }
    byBase.set(parsed.base, cur)
  }
  const result = new Map<string, AcpModelContextSizes>()
  for (const [base, info] of byBase) {
    if (info.hasMaxVariant) {
      result.set(base, {
        contextSizes: [
          { value: 'standard', label: formatWindowTokens(info.contextWindow) },
          {
            value: 'max',
            label: formatWindowTokens(info.maxContextWindow ?? 1_000_000),
            description: 'Max context'
          }
        ],
        defaultContextSize: 'standard'
      })
    } else {
      result.set(base, { contextSizes: [] })
    }
  }
  return result
}

export const TRAE_MODEL_VARIANT_FAMILIES: AcpModelVariantFamilies = {
  supportsContextSize: true,
  collapseChoices(models) {
    const seen = new Set<string>()
    const collapsed: AcpListedModelChoice[] = []
    for (const model of models) {
      const parsed = parseTraeCompositeModelId(model.id)
      if (seen.has(parsed.base)) {
        continue
      }
      seen.add(parsed.base)
      collapsed.push({
        id: parsed.base,
        label: stripTraeLabelSuffix(model.label),
        ...(model.description ? { description: model.description } : {}),
        ...(parsed.effort ? { levelVariants: true as const } : {})
      })
    }
    return collapsed
  },
  splitCurrent(modelId, rawModels) {
    const parsed = parseTraeCompositeModelId(modelId)
    const variants = collectFamilyVariants(parsed.base, rawModels)
    const hasMaxVariant = variants.some((v) => v.parsed.contextSize === 'max')
    return {
      model: parsed.base,
      ...(parsed.effort ? { effort: parsed.effort } : {}),
      ...(hasMaxVariant ? { contextSize: parsed.contextSize } : {})
    }
  },
  resolveModelId(family, effort, rawModels, currentRawModel, contextSize) {
    // Direct concrete modelId passthrough when caller already named an exact listed variant.
    if (
      effort === undefined &&
      contextSize === undefined &&
      rawModels.some((entry) => entry.id === family)
    ) {
      return family
    }
    const base = parseTraeCompositeModelId(family).base
    const variants = collectFamilyVariants(base, rawModels)
    if (variants.length === 0) {
      return null
    }
    const currentParsed = currentRawModel ? parseTraeCompositeModelId(currentRawModel) : null
    const wantsMax =
      contextSize !== undefined ? contextSize === 'max' : currentParsed?.contextSize === 'max'
    const hasMax = variants.some((v) => v.parsed.contextSize === 'max')
    const targetCtx: 'standard' | 'max' = wantsMax && hasMax ? 'max' : 'standard'
    const pool = variants.filter((v) => v.parsed.contextSize === targetCtx)
    const effectivePool = pool.length > 0 ? pool : variants
    const supportedEfforts = effectivePool
      .map((v) => v.parsed.effort)
      .filter((e): e is TraeReasoningLevel => e !== undefined)
    if (supportedEfforts.length === 0) {
      return effectivePool[0]?.id ?? null
    }
    const requestedEffort = effort ?? currentParsed?.effort
    const chosenEffort = clampTraeEffort(requestedEffort, supportedEfforts)
    return (
      effectivePool.find((v) => v.parsed.effort === chosenEffort)?.id ??
      effectivePool[0]?.id ??
      null
    )
  },
  efforts(family, rawModels) {
    return effortsForVariants(collectFamilyVariants(family, rawModels))
  },
  effortsByFamily(rawModels) {
    const grouped = new Map<string, { parsed: ParsedTraeModelId }[]>()
    for (const model of rawModels) {
      const parsed = parseTraeCompositeModelId(model.id)
      grouped.set(parsed.base, [...(grouped.get(parsed.base) ?? []), { parsed }])
    }
    const map = new Map<string, AcpAdvertisedEfforts>()
    for (const [base, entries] of grouped) {
      const adv = effortsForVariants(entries)
      if (adv) {
        map.set(base, adv)
      }
    }
    return map
  },
  contextSizesByFamily: traeContextSizesByFamily
}
