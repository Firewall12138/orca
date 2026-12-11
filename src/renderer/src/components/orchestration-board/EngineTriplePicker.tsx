import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import type {
  AgentCatalogItem,
  EngineSelection,
  OrchestrationAgentId
} from '../../../../shared/orchestration-board/orchestration-board-types'

type EngineTriplePickerProps = {
  catalog: readonly AgentCatalogItem[]
  value: EngineSelection
  onChange: (next: EngineSelection) => void
  compact?: boolean
  className?: string
}

export function EngineTriplePicker({
  catalog,
  value,
  onChange,
  compact = false,
  className
}: EngineTriplePickerProps): React.JSX.Element {
  const activeAgent = catalog.find((item) => item.id === value.agent) ?? catalog[0]
  const models = activeAgent?.models ?? []
  const activeModel = models.find((item) => item.id === value.model) ?? models[0]
  const efforts = activeModel?.efforts ?? ['low', 'medium', 'high']
  const triggerSize = compact ? 'xs' : 'sm'

  const handleAgentChange = (agentId: string) => {
    const nextAgent = catalog.find((item) => item.id === agentId)
    if (!nextAgent) {
      return
    }
    const firstModel = nextAgent.models[0]
    onChange({
      agent: nextAgent.id as OrchestrationAgentId,
      model: firstModel?.id ?? '',
      effort: firstModel?.defaultEffort ?? firstModel?.efforts[0] ?? 'high'
    })
  }

  const handleModelChange = (modelId: string) => {
    const nextModel = models.find((item) => item.id === modelId)
    const nextEffort =
      nextModel && nextModel.efforts.includes(value.effort)
        ? value.effort
        : (nextModel?.defaultEffort ?? nextModel?.efforts[0] ?? 'high')
    onChange({
      agent: value.agent,
      model: modelId,
      effort: nextEffort
    })
  }

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(84px,0.9fr)_minmax(120px,1.5fr)_minmax(76px,0.8fr)] gap-1.5',
        className
      )}
    >
      <Select value={value.agent} onValueChange={handleAgentChange}>
        <SelectTrigger size={triggerSize} density="compact" className="w-full" aria-label="Agent">
          <SelectValue placeholder="Agent" />
        </SelectTrigger>
        <SelectContent>
          {catalog.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {agent.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select value={activeModel?.id ?? value.model} onValueChange={handleModelChange}>
        <SelectTrigger size={triggerSize} density="compact" className="w-full" aria-label="模型">
          <SelectValue placeholder="模型" />
        </SelectTrigger>
        <SelectContent>
          {models.map((model) => (
            <SelectItem key={model.id} value={model.id}>
              {model.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={efforts.includes(value.effort) ? value.effort : (efforts[0] ?? 'high')}
        onValueChange={(effort) => onChange({ ...value, effort })}
      >
        <SelectTrigger size={triggerSize} density="compact" className="w-full" aria-label="档位">
          <SelectValue placeholder="档位" />
        </SelectTrigger>
        <SelectContent>
          {efforts.map((effort) => (
            <SelectItem key={effort} value={effort}>
              {effort}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
