import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'

const modelEntry = lazyZodSchema(() =>
  z.object({
    config_name: z.string().min(1).nullish(),
    name: z.string().min(1),
    description: z.string().optional(),
    context_window: z.number().optional(),
    _meta: z
      .object({
        trae: z
          .object({
            contextWindow: z.number().optional(),
            maxContextWindow: z.number().optional(),
            supportsMaxMode: z.boolean().optional()
          })
          .optional()
      })
      .optional()
  })
)

const TRAE_GPT_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' }
]

const TRAE_GLM_FLASH_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' }
]

const TRAE_THREE_LEVEL_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

/** Infers TRAE's real per-family effort ladder when only `traecli models --json` metadata is available. */
export function inferTraeModelEfforts(modelId: string): { value: string; label: string }[] {
  const lower = modelId.toLowerCase()
  if (lower.startsWith('gpt-')) {
    return TRAE_GPT_EFFORTS
  }
  if (lower.startsWith('glm-') || lower.includes('v4.1-flash')) {
    return TRAE_GLM_FLASH_EFFORTS
  }
  if (lower.includes('deepseek-v4-pro') || lower.includes('seed-dogfooding')) {
    return TRAE_THREE_LEVEL_EFFORTS
  }
  if (lower.startsWith('doubao-') || lower.includes('proxy_plugin')) {
    return []
  }
  return TRAE_THREE_LEVEL_EFFORTS
}

function formatWindowLabel(tokens?: number): string {
  if (!tokens || tokens <= 0) {
    return 'Standard'
  }
  return tokens >= 1_000_000
    ? `${Math.round(tokens / 100_000) / 10}M`
    : `${Math.round(tokens / 1000)}K`
}

export function parseTraeModelListing(stdout: string): AgentSessionModelOption[] {
  return z
    .array(z.unknown())
    .parse(JSON.parse(stdout))
    .flatMap((row) => {
      const parsed = modelEntry.safeParse(row)
      if (!parsed.success) {
        return []
      }
      const model = parsed.data
      const traeMeta = model._meta?.trae
      const supportsMax = traeMeta?.supportsMaxMode === true
      const baseWindow = traeMeta?.contextWindow ?? model.context_window
      const maxWindow = traeMeta?.maxContextWindow
      const id = model.config_name ?? model.name
      const efforts = inferTraeModelEfforts(id)
      // Models without reasoning effort variants in ACP do not expose `/max/*` ACP variants either.
      const exposesMaxVariant = supportsMax && efforts.length > 0
      return [
        {
          id,
          label: model.name,
          ...(model.description ? { description: model.description } : {}),
          isDefault: false,
          efforts,
          ...(exposesMaxVariant
            ? {
                contextSizes: [
                  { value: 'standard', label: formatWindowLabel(baseWindow) },
                  {
                    value: 'max',
                    label: formatWindowLabel(maxWindow ?? 1_000_000),
                    description: 'Max context'
                  }
                ],
                defaultContextSize: 'standard'
              }
            : traeMeta?.supportsMaxMode === false
              ? { contextSizes: [] }
              : {})
        }
      ]
    })
}
