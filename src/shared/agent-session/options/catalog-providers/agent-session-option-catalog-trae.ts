import type {
  AgentSessionOptionCatalog,
  CatalogModel,
  CatalogOption
} from './agent-session-option-catalog-types'
import { agentChoiceCliApply } from '../../../agent-launch/choices/agent-choice-cli-apply'

const TRAE_GPT_EFFORT_CHOICES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' }
]

const TRAE_MAX_EFFORT_CHOICES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' }
]

const TRAE_THREE_EFFORT_CHOICES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

function traeEffortOption(choices: typeof TRAE_GPT_EFFORT_CHOICES): CatalogOption {
  return {
    id: 'effort',
    label: 'Reasoning effort',
    category: 'thought_level',
    kind: {
      type: 'select',
      choices,
      defaultValue: 'high'
    },
    apply: {
      ...agentChoiceCliApply(
        'trae',
        [
          {
            kind: 'config',
            names: ['-c', '--config'],
            key: 'model_reasoning_effort',
            lift: 'codex-bare-string'
          }
        ],
        '-c'
      ),
      midSession: { kind: 'agent-picker', command: '/model', delivery: 'type' }
    }
  }
}

function effortsForTraeModel(id: string): typeof TRAE_GPT_EFFORT_CHOICES {
  const lower = id.toLowerCase()
  if (lower.startsWith('gpt-')) {
    return TRAE_GPT_EFFORT_CHOICES
  }
  if (lower.startsWith('glm-') || lower.includes('v4.1-flash')) {
    return TRAE_MAX_EFFORT_CHOICES
  }
  if (lower.startsWith('doubao-') || lower.includes('proxy_plugin')) {
    return []
  }
  return TRAE_THREE_EFFORT_CHOICES
}

const TRAE_CONTEXT_SIZE_OPTION: CatalogOption = {
  id: 'contextSize',
  label: 'Context',
  category: 'mode',
  kind: {
    type: 'select',
    choices: [
      { value: 'standard', label: 'Standard' },
      { value: 'max', label: 'Max (1M)' }
    ],
    defaultValue: 'standard'
  },
  apply: agentChoiceCliApply(
    'trae',
    [
      {
        kind: 'config',
        names: ['-c', '--config'],
        key: 'model_backend_variant',
        lift: 'codex-bare-string'
      }
    ],
    '-c'
  )
}

function parseTraeCatalogModels(stdout: string): CatalogModel[] {
  const parsed = JSON.parse(stdout) as unknown
  if (!Array.isArray(parsed)) {
    return []
  }
  const rows: CatalogModel[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name : ''
    const configName = typeof record.config_name === 'string' ? record.config_name : ''
    const id = configName || name
    if (!id) {
      continue
    }
    const meta = (record._meta as Record<string, unknown> | undefined)?.trae as
      | Record<string, unknown>
      | undefined
    const supportsMax = meta?.supportsMaxMode === true
    const cw =
      typeof meta?.contextWindow === 'number'
        ? meta.contextWindow
        : typeof record.context_window === 'number'
          ? record.context_window
          : undefined
    const efforts = effortsForTraeModel(id)
    const options: CatalogOption[] = [
      ...(efforts.length > 0 ? [traeEffortOption(efforts)] : []),
      ...(supportsMax && efforts.length > 0 ? [TRAE_CONTEXT_SIZE_OPTION] : [])
    ]
    rows.push({
      id,
      label: name || id,
      ...(typeof record.description === 'string' ? { description: record.description } : {}),
      ...(cw ? { contextWindowTokens: cw } : {}),
      options
    })
  }
  return rows
}

export const TRAE_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  models: [
    {
      id: 'gpt-6.2-sol',
      label: 'GPT-6.2-Sol',
      options: [traeEffortOption(TRAE_GPT_EFFORT_CHOICES), TRAE_CONTEXT_SIZE_OPTION]
    },
    {
      id: 'glm-5.4',
      label: 'GLM-5.4',
      options: [traeEffortOption(TRAE_MAX_EFFORT_CHOICES), TRAE_CONTEXT_SIZE_OPTION]
    },
    {
      id: 'deepseek-v4.1-flash',
      label: 'DeepSeek-V4.1-Flash',
      options: [traeEffortOption(TRAE_MAX_EFFORT_CHOICES), TRAE_CONTEXT_SIZE_OPTION]
    },
    {
      id: 'Doubao-Seed-Code-UltraFast',
      label: 'Seed-Code-UltraFast',
      options: []
    }
  ],
  modelApply: {
    ...agentChoiceCliApply(
      'trae',
      [
        {
          kind: 'config',
          names: ['-c', '--config'],
          key: 'model',
          lift: 'codex-bare-string'
        },
        {
          kind: 'value',
          names: ['-m', '--model'],
          lift: 'separate-and-long-equals'
        }
      ],
      '-c'
    ),
    midSession: { kind: 'agent-picker', command: '/model', delivery: 'type' }
  },
  unknownModelOptions: [traeEffortOption(TRAE_THREE_EFFORT_CHOICES)],
  listModels: {
    command: 'traecli models --json',
    parse: parseTraeCatalogModels
  }
}
