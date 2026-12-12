import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import { useMemo, useState } from 'react'
import { resolveVisibleAgentCatalog } from '../../../../shared/orchestration-board/orchestration-agent-catalog'
import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  EngineSelection,
  OrchestrationAgentId
} from '../../../../shared/orchestration-board/orchestration-board-types'

const EXPAND_HIDDEN_VALUE = '__expand_hidden_agents__'
const DEFAULT_MODEL_VALUE = '__agent_default_model__'
const DEFAULT_EFFORT_VALUE = '__model_default_effort__'
const TRIGGER_CLASS = 'min-w-0 w-full'

type EngineTriplePickerProps = {
  catalog: readonly AgentCatalogItem[]
  agentPreferences?: AgentVisibilityPreferences
  value: EngineSelection
  onChange: (next: EngineSelection) => void
  compact?: boolean
  className?: string
}

export function EngineTriplePicker({
  catalog,
  agentPreferences,
  value,
  onChange,
  compact = false,
  className
}: EngineTriplePickerProps): React.JSX.Element {
  const [showAllAgents, setShowAllAgents] = useState(false)
  const favoriteSet = useMemo(
    () => new Set(agentPreferences?.favorites ?? []),
    [agentPreferences?.favorites]
  )
  const { items: visibleAgents, hiddenCount } = useMemo(
    () => resolveVisibleAgentCatalog(catalog, agentPreferences, value.agent, showAllAgents),
    [agentPreferences, catalog, showAllAgents, value.agent]
  )

  const activeAgent =
    catalog.find((item) => item.id === value.agent) ?? visibleAgents[0] ?? catalog[0]
  const models = activeAgent?.models ?? []
  const activeModel = models.find((item) => item.id === value.model) ?? models[0]
  const efforts = activeModel?.efforts ?? []
  const contextSizes =
    activeModel?.contextSizes && activeModel.contextSizes.length > 1
      ? activeModel.contextSizes
      : null
  const triggerSize = compact ? 'xs' : 'sm'

  const handleAgentChange = (agentId: string) => {
    if (agentId === EXPAND_HIDDEN_VALUE) {
      setShowAllAgents(true)
      return
    }
    const nextAgent = catalog.find((item) => item.id === agentId)
    if (!nextAgent) {
      return
    }
    const firstModel = nextAgent.models[0]
    const firstEffort = firstModel?.efforts.length
      ? firstModel.defaultEffort || firstModel.efforts[0] || ''
      : ''
    const nextContextSize =
      firstModel?.contextSizes && firstModel.contextSizes.length > 1
        ? (firstModel.defaultContextSize ?? firstModel.contextSizes[0]?.value)
        : undefined
    onChange({
      agent: nextAgent.id as OrchestrationAgentId,
      model: firstModel?.id ?? '',
      effort: firstEffort,
      ...(nextContextSize ? { contextSize: nextContextSize } : {})
    })
  }

  const handleModelChange = (modelId: string) => {
    if (modelId === DEFAULT_MODEL_VALUE) {
      onChange({ agent: value.agent, model: '', effort: '' })
      return
    }
    const nextModel = models.find((item) => item.id === modelId)
    const nextEffort = !nextModel?.efforts.length
      ? ''
      : nextModel.efforts.includes(value.effort)
        ? value.effort
        : nextModel.defaultEffort || nextModel.efforts[0] || ''
    const nextContextSizes =
      nextModel?.contextSizes && nextModel.contextSizes.length > 1
        ? nextModel.contextSizes
        : undefined
    const nextContextSize = nextContextSizes
      ? value.contextSize && nextContextSizes.some((c) => c.value === value.contextSize)
        ? value.contextSize
        : (nextModel?.defaultContextSize ?? nextContextSizes[0]?.value)
      : undefined
    onChange({
      agent: value.agent,
      model: modelId,
      effort: nextEffort,
      ...(nextContextSize ? { contextSize: nextContextSize } : {})
    })
  }

  const selectedModelValue =
    models.length > 0 ? (activeModel?.id ?? value.model) : DEFAULT_MODEL_VALUE
  const selectedEffortValue =
    efforts.length > 0
      ? efforts.includes(value.effort)
        ? value.effort
        : activeModel?.defaultEffort || efforts[0] || DEFAULT_EFFORT_VALUE
      : DEFAULT_EFFORT_VALUE
  const selectedContextValue = contextSizes
    ? value.contextSize && contextSizes.some((c) => c.value === value.contextSize)
      ? value.contextSize
      : (activeModel?.defaultContextSize ?? contextSizes[0]!.value)
    : ''

  return (
    <div
      className={cn(
        contextSizes
          ? 'grid min-w-0 w-full grid-cols-[minmax(96px,0.95fr)_minmax(144px,1.5fr)_minmax(76px,0.75fr)_minmax(82px,0.78fr)] gap-1.5'
          : 'grid min-w-0 w-full grid-cols-[minmax(96px,0.95fr)_minmax(156px,1.65fr)_minmax(82px,0.8fr)] gap-1.5',
        className
      )}
    >
      <Select value={value.agent} onValueChange={handleAgentChange}>
        <SelectTrigger
          size={triggerSize}
          density="compact"
          className={TRIGGER_CLASS}
          aria-label="Agent"
        >
          <SelectValue placeholder="Agent" />
        </SelectTrigger>
        <SelectContent>
          {visibleAgents.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {favoriteSet.has(agent.id) ? `★ ${agent.label}` : agent.label}
              {!agent.available ? ' (未检测)' : ''}
            </SelectItem>
          ))}
          {hiddenCount > 0 && !showAllAgents ? (
            <SelectItem value={EXPAND_HIDDEN_VALUE}>
              展开其余 {hiddenCount} 个隐藏智能体…
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>

      <Select
        value={selectedModelValue}
        disabled={models.length === 0}
        onValueChange={handleModelChange}
      >
        <SelectTrigger
          size={triggerSize}
          density="compact"
          className={TRIGGER_CLASS}
          aria-label="模型"
        >
          <SelectValue placeholder="模型" />
        </SelectTrigger>
        <SelectContent>
          {models.length > 0 ? (
            models.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.label}
              </SelectItem>
            ))
          ) : (
            <SelectItem value={DEFAULT_MODEL_VALUE}>默认模型</SelectItem>
          )}
        </SelectContent>
      </Select>

      <Select
        value={selectedEffortValue}
        disabled={efforts.length === 0}
        onValueChange={(effort) =>
          onChange({
            agent: value.agent,
            model: selectedModelValue === DEFAULT_MODEL_VALUE ? '' : selectedModelValue,
            effort: effort === DEFAULT_EFFORT_VALUE ? '' : effort,
            ...(contextSizes && selectedContextValue ? { contextSize: selectedContextValue } : {})
          })
        }
      >
        <SelectTrigger
          size={triggerSize}
          density="compact"
          className={TRIGGER_CLASS}
          aria-label="档位"
        >
          <SelectValue placeholder="档位" />
        </SelectTrigger>
        <SelectContent>
          {efforts.length > 0 ? (
            efforts.map((effort) => (
              <SelectItem key={effort} value={effort}>
                {effort}
              </SelectItem>
            ))
          ) : (
            <SelectItem value={DEFAULT_EFFORT_VALUE}>默认</SelectItem>
          )}
        </SelectContent>
      </Select>

      {contextSizes ? (
        <Select
          value={selectedContextValue}
          onValueChange={(contextSize) =>
            onChange({
              agent: value.agent,
              model: selectedModelValue === DEFAULT_MODEL_VALUE ? '' : selectedModelValue,
              effort: selectedEffortValue === DEFAULT_EFFORT_VALUE ? '' : selectedEffortValue,
              contextSize
            })
          }
        >
          <SelectTrigger
            size={triggerSize}
            density="compact"
            className={TRIGGER_CLASS}
            aria-label="上下文窗口"
          >
            <SelectValue placeholder="上下文" />
          </SelectTrigger>
          <SelectContent>
            {contextSizes.map((choice) => (
              <SelectItem
                key={choice.value}
                value={choice.value}
                description={choice.value === 'max' ? 'Max 长上下文' : '标准上下文'}
              >
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}
