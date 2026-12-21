import type { AgentSessionOptionChoice } from '../../../shared/agent-session/agent-session-wire'
import type { ModelInfo } from '../generated/acp-protocol.generated'

export type AcpAdvertisedEfforts = {
  efforts: AgentSessionOptionChoice[]
  chatEfforts?: AgentSessionOptionChoice[]
  effortsKnown?: false
  defaultEffort?: string
  declaredDefaultEffort?: string | null
  levelVariants?: true
}

export type AcpListedModelChoice = {
  id: string
  label: string
  description?: string
  levelVariants?: true
}

export type AcpModelContextSizes = {
  contextSizes: AgentSessionOptionChoice[]
  defaultContextSize?: string
}

export type AcpModelVariantFamilies = {
  /** True when the variant family encodes context-size choices (e.g. TRAE standard vs /max). */
  supportsContextSize?: true
  collapseChoices(models: readonly AcpListedModelChoice[]): AcpListedModelChoice[]
  splitCurrent(
    modelId: string,
    rawModels: readonly AcpListedModelChoice[]
  ): { model: string; effort?: string; contextSize?: string } | null
  resolveModelId(
    family: string,
    effort: string | undefined,
    rawModels: readonly AcpListedModelChoice[],
    currentRawModel?: string,
    contextSize?: string
  ): string | null
  efforts(
    family: string,
    rawModels: readonly AcpListedModelChoice[]
  ): AcpAdvertisedEfforts | undefined
  /** Pre-indexes variant efforts for all families in one pass when building a model menu. */
  effortsByFamily?(
    rawModels: readonly AcpListedModelChoice[]
  ): ReadonlyMap<string, AcpAdvertisedEfforts>
  /** Per-family context-size options derived from live ACP availableModels metadata. */
  contextSizesByFamily?(
    availableModels: readonly ModelInfo[]
  ): ReadonlyMap<string, AcpModelContextSizes>
}
