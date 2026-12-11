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

const TRAE_REASONING_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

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
      return [
        {
          id: model.config_name ?? model.name,
          label: model.name,
          ...(model.description ? { description: model.description } : {}),
          isDefault: false,
          efforts: TRAE_REASONING_EFFORTS,
          ...(supportsMax
            ? {
                contextSizes: [
                  { value: 'standard', label: formatWindowLabel(baseWindow) },
                  { value: 'max', label: `Max (${formatWindowLabel(maxWindow ?? 1_000_000)})` }
                ],
                defaultContextSize: 'standard'
              }
            : {})
        }
      ]
    })
}
