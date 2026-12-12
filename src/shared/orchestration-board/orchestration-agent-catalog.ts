import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import { tuiAgentDisplayName } from '../agent-launch/catalog/tui-agent-display-names'
import { NATIVE_CHAT_AGENTS } from '../agent-launch/permissions/agent-chat-permission-support'
import { getAgentSessionOptionLaunchCatalog } from '../agent-session/options/agent-session-option-catalog'
import type { CatalogModel } from '../agent-session/options/catalog-providers/agent-session-option-catalog-types'
import type { AgentSessionModelOption } from '../agent-session/options/model-catalog/agent-session-model-option'
import type {
  AgentCatalogItem,
  AgentModelChoice,
  AgentVisibilityPreferences,
  OrchestrationAgentId
} from './orchestration-board-types'

export const UNIVERSAL_ORCHESTRATION_AGENTS: readonly OrchestrationAgentId[] = NATIVE_CHAT_AGENTS

export const DEFAULT_AGENT_VISIBILITY_PREFERENCES: AgentVisibilityPreferences = {
  favorites: [],
  hidden: [],
  onlyShowFavorites: false
}

const CURATED_FALLBACK_MODELS: Partial<Record<OrchestrationAgentId, AgentModelChoice[]>> = {
  trae: [
    {
      id: 'glm-5.4',
      label: 'GLM-5.4',
      efforts: ['low', 'medium', 'high', 'max'],
      defaultEffort: 'max',
      contextSizes: [
        { value: 'standard', label: '200K' },
        { value: 'max', label: '1M' }
      ],
      defaultContextSize: 'standard',
      supportsMaxContext: true
    },
    {
      id: 'gpt-6.2-sol',
      label: 'GPT-6.2-Sol',
      efforts: ['low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'xhigh',
      contextSizes: [
        { value: 'standard', label: '475K' },
        { value: 'max', label: '1M' }
      ],
      defaultContextSize: 'standard',
      supportsMaxContext: true
    },
    {
      id: 'deepseek-v4.1-flash',
      label: 'DeepSeek-V4.1-Flash',
      efforts: ['low', 'medium', 'high', 'max'],
      defaultEffort: 'high',
      contextSizes: [
        { value: 'standard', label: '200K' },
        { value: 'max', label: '1M' }
      ],
      defaultContextSize: 'standard',
      supportsMaxContext: true
    },
    {
      id: 'Doubao-Seed-Code-UltraFast',
      label: 'Seed-Code-UltraFast',
      efforts: [],
      defaultEffort: '',
      supportsMaxContext: false
    }
  ],
  codex: [
    {
      id: 'llmbox/gemini-4-neon',
      label: 'Gemini-4-Neon',
      efforts: ['low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'high'
    },
    {
      id: 'llmbox/gpt-6.2-sol',
      label: 'GPT-6.2-Sol',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      defaultEffort: 'high'
    },
    {
      id: 'gpt-6-luna',
      label: 'GPT-6-Luna',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'medium'
    }
  ],
  cursor: [
    {
      id: 'gemini-4-neon',
      label: 'Gemini-4-Neon',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high'
    },
    {
      id: 'claude-4.5-sonnet',
      label: 'Claude-4.5-Sonnet',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high'
    }
  ]
}

function modelChoiceFromCatalogModel(model: CatalogModel): AgentModelChoice {
  const effortOpt = model.options.find((opt) => opt.id === 'effort' && opt.kind.type === 'select')
  const efforts =
    effortOpt?.kind.type === 'select' ? effortOpt.kind.choices.map((c) => c.value) : []
  const defaultEffort =
    effortOpt?.kind.type === 'select' && effortOpt.kind.defaultValue
      ? effortOpt.kind.defaultValue
      : efforts.includes('high')
        ? 'high'
        : (efforts[0] ?? '')
  const ctxOpt = model.options.find((opt) => opt.id === 'contextSize' && opt.kind.type === 'select')
  const contextSizes =
    ctxOpt?.kind.type === 'select'
      ? ctxOpt.kind.choices.map((c) => ({ value: c.value, label: c.label }))
      : undefined
  const defaultContextSize = ctxOpt?.kind.type === 'select' ? ctxOpt.kind.defaultValue : undefined
  return {
    id: model.id,
    label: model.label,
    efforts,
    defaultEffort,
    ...(contextSizes && contextSizes.length > 0 ? { contextSizes } : {}),
    ...(defaultContextSize ? { defaultContextSize } : {}),
    ...(contextSizes && contextSizes.length > 1 ? { supportsMaxContext: true } : {})
  }
}

export function modelChoiceFromSessionOption(model: AgentSessionModelOption): AgentModelChoice {
  const efforts = model.efforts.map((choice) => choice.value)
  const defaultEffort =
    model.defaultEffort && efforts.includes(model.defaultEffort)
      ? model.defaultEffort
      : efforts.includes('high')
        ? 'high'
        : (efforts[0] ?? '')
  const contextSizes = model.contextSizes?.map((choice) => ({
    value: choice.value,
    label: choice.label
  }))
  return {
    id: model.id,
    label: model.label,
    efforts,
    defaultEffort,
    ...(contextSizes && contextSizes.length > 0 ? { contextSizes } : {}),
    ...(model.defaultContextSize ? { defaultContextSize: model.defaultContextSize } : {}),
    ...(contextSizes && contextSizes.length > 1 ? { supportsMaxContext: true } : {})
  }
}

export function buildUniversalDefaultAgentCatalog(): AgentCatalogItem[] {
  return UNIVERSAL_ORCHESTRATION_AGENTS.map((agent) => {
    const launchCatalog = getAgentSessionOptionLaunchCatalog(agent)
    const launchModels = (launchCatalog?.models ?? []).map(modelChoiceFromCatalogModel)
    const curated = CURATED_FALLBACK_MODELS[agent]
    const models = curated
      ? [...curated, ...launchModels.filter((row) => !curated.some((item) => item.id === row.id))]
      : launchModels
    return {
      id: agent,
      label: tuiAgentDisplayName(agent) ?? agent,
      available: false,
      models
    }
  })
}

export function normalizeAgentVisibilityPreferences(
  raw?: Partial<AgentVisibilityPreferences> | null
): AgentVisibilityPreferences {
  const dedupe = (list: unknown): OrchestrationAgentId[] => {
    if (!Array.isArray(list)) {
      return []
    }
    const seen = new Set<OrchestrationAgentId>()
    for (const item of list) {
      if (typeof item === 'string' && isTuiAgent(item)) {
        seen.add(item)
      }
    }
    return [...seen]
  }
  const favorites = dedupe(raw?.favorites)
  const favoriteSet = new Set(favorites)
  const hidden = dedupe(raw?.hidden).filter((id) => !favoriteSet.has(id))
  return {
    favorites,
    hidden,
    onlyShowFavorites: raw?.onlyShowFavorites === true
  }
}

/** Merges persisted and live-discovered models onto the complete Orca native-chat agent roster. */
export function mergeUniversalAgentCatalog(input: {
  persisted?: readonly AgentCatalogItem[]
  liveModelsByAgent?: ReadonlyMap<string, readonly AgentModelChoice[]>
  installedAgents?: ReadonlySet<string>
}): AgentCatalogItem[] {
  const defaults = buildUniversalDefaultAgentCatalog()
  const persistedById = new Map((input.persisted ?? []).map((item) => [item.id, item]))
  return defaults.map((base) => {
    const saved = persistedById.get(base.id)
    const liveModels = input.liveModelsByAgent?.get(base.id)
    const models =
      liveModels && liveModels.length > 0
        ? [...liveModels]
        : saved && saved.models.length > 0 && base.id !== 'trae'
          ? saved.models
          : base.models
    const available =
      input.installedAgents !== undefined
        ? input.installedAgents.has(base.id)
        : (saved?.available ?? base.available)
    return {
      id: base.id,
      label: base.label,
      available,
      models
    }
  })
}

export function sortAgentCatalog(
  catalog: readonly AgentCatalogItem[],
  preferences?: AgentVisibilityPreferences
): AgentCatalogItem[] {
  const favOrder = new Map((preferences?.favorites ?? []).map((id, idx) => [id, idx]))
  const baseOrder = new Map(catalog.map((item, idx) => [item.id, idx]))
  return [...catalog].sort((a, b) => {
    const favA = favOrder.has(a.id) ? favOrder.get(a.id)! : Number.POSITIVE_INFINITY
    const favB = favOrder.has(b.id) ? favOrder.get(b.id)! : Number.POSITIVE_INFINITY
    if (favA !== favB) {
      return favA - favB
    }
    if (a.available !== b.available) {
      return a.available ? -1 : 1
    }
    return (baseOrder.get(a.id) ?? 0) - (baseOrder.get(b.id) ?? 0)
  })
}

/** Returns ordered, visibility-filtered agents while keeping `pinnedAgent` reachable. */
export function resolveVisibleAgentCatalog(
  catalog: readonly AgentCatalogItem[],
  preferences?: AgentVisibilityPreferences,
  pinnedAgent?: OrchestrationAgentId,
  includeHidden = false
): { items: AgentCatalogItem[]; hiddenCount: number } {
  const ordered = sortAgentCatalog(catalog, preferences)
  if (includeHidden || !preferences) {
    return { items: ordered, hiddenCount: 0 }
  }
  const favSet = new Set(preferences.favorites)
  const hiddenSet = new Set(preferences.hidden)
  const filterOnlyFav = preferences.onlyShowFavorites && favSet.size > 0
  const visible: AgentCatalogItem[] = []
  let hiddenCount = 0
  for (const item of ordered) {
    const isPinned = pinnedAgent !== undefined && item.id === pinnedAgent
    const excluded =
      !isPinned && (hiddenSet.has(item.id) || (filterOnlyFav && !favSet.has(item.id)))
    if (excluded) {
      hiddenCount += 1
    } else {
      visible.push(item)
    }
  }
  return {
    items: visible.length > 0 ? visible : ordered,
    hiddenCount: visible.length > 0 ? hiddenCount : 0
  }
}
