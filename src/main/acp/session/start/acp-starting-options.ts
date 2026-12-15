import type { StructuredAgentSessionAcquireInput } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'
import type { AcpStructuredOptions } from '../../options/acp-structured-options'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import type { AcpStructuredChild } from '../children/acp-structured-child'
import {
  ACP_OPTION_WRITE_TIMEOUT_MS,
  type AcpStructuredSessionAdapterDeps
} from '../acp-structured-session-adapter-deps'
import { writeAcpSessionOption } from '../../options/acp-session-option-write'
import { acpAgentName } from '../acp-structured-agent-definitions'

type StartingOptionsInput = {
  launch: Pick<AcpStructuredLaunch, 'spec' | 'launchModel' | 'startupOptions'>
  options: AcpStructuredOptions
  connection: AcpStructuredConnection
  permissionMode: StructuredAgentSessionAcquireInput['permissionMode']
  permissionModes: AcpStructuredChild['permissionModes']
  newSession: boolean
  signal: AbortSignal
  assertCurrent: () => void
} & Pick<AcpStructuredSessionAdapterDeps, 'optionWriteTimeoutMs'>

const STARTING_OPTIONS = [
  { key: 'model', label: 'model' },
  { key: 'contextSize', label: 'context size' },
  { key: 'effort', label: 'reasoning effort' },
  { key: 'fastMode', label: 'fast mode' }
] as const

async function applyStartingOption(
  input: StartingOptionsInput,
  { key, label }: (typeof STARTING_OPTIONS)[number],
  value: string,
  force = false
): Promise<void> {
  const { launch, options, connection, assertCurrent } = input
  const agentName = acpAgentName(launch.spec.agent)
  assertCurrent()
  options.notePick(key)
  if (!force && String(options.read().current[key]) === value) {
    options.adoptOwnWrite(key, value)
    return
  }
  const write = options.write(key, value)
  if (!write) {
    throw new Error(`${agentName} cannot apply the selected ${label}: ${value}`)
  }
  await writeAcpSessionOption(connection, options, write, {
    agent: launch.spec.agent,
    timeoutMs: input.optionWriteTimeoutMs ?? ACP_OPTION_WRITE_TIMEOUT_MS,
    signal: input.signal,
    onUncertain: () => void connection.close(),
    key,
    value
  })
  assertCurrent()
  if (String(options.read().current[key]) !== value) {
    throw new Error(`${agentName} did not confirm the selected ${label}: ${value}`)
  }
}

const ORDERED_EFFORT_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra'
] as const

function clampOrderedEffort(requested: string, offered: readonly string[]): string | null {
  const reqIdx = ORDERED_EFFORT_LEVELS.indexOf(
    requested.toLowerCase() as (typeof ORDERED_EFFORT_LEVELS)[number]
  )
  if (reqIdx === -1 || offered.length === 0) {
    return null
  }
  let best: string | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const candidate of offered) {
    const idx = ORDERED_EFFORT_LEVELS.indexOf(
      candidate.toLowerCase() as (typeof ORDERED_EFFORT_LEVELS)[number]
    )
    if (idx === -1) {
      continue
    }
    const dist = Math.abs(idx - reqIdx)
    if (dist < bestDist) {
      best = candidate
      bestDist = dist
    }
  }
  return best
}

function resolveCompatibleStartingValue(
  options: AcpStructuredOptions,
  key: (typeof STARTING_OPTIONS)[number]['key'],
  value: string
): string | null {
  if (key === 'model') {
    const menu = options.read()
    const exact = menu.models.find((model) => model.id === value)
    if (exact) {
      return exact.id
    }
    const name = value.toLowerCase()
    const matches = menu.models.filter(
      (model) => model.id.toLowerCase() === name || model.label.toLowerCase() === name
    )
    return matches.length === 1 ? matches[0].id : value
  }
  if (key !== 'effort' && key !== 'contextSize') {
    return value
  }
  const menu = options.read()
  const currentModel = menu.models.find((m) => m.id === menu.current.model)
  if (!currentModel) {
    return value
  }
  if (key === 'contextSize') {
    const choices = currentModel.contextSizes ?? []
    if (choices.length === 0) {
      return null
    }
    return choices.some((c) => c.value === value)
      ? value
      : (currentModel.defaultContextSize ?? null)
  }
  if (currentModel.effortsKnown === false) {
    return value
  }
  const efforts = currentModel.efforts
  if (efforts.length === 0) {
    return null
  }
  if (efforts.some((c) => c.value === value)) {
    return value
  }
  return clampOrderedEffort(
    value,
    efforts.map((c) => c.value)
  )
}

export async function applyAcpStartingOptions(input: StartingOptionsInput): Promise<void> {
  const { launch, options } = input
  const agentName = acpAgentName(launch.spec.agent)
  if (!input.newSession) {
    return
  }
  if (launch.launchModel) {
    options.adoptLaunchModel(launch.launchModel)
  }
  // A model change refreshes the other controls, so apply its context and effort afterward.
  const appliedTargets: Partial<Record<(typeof STARTING_OPTIONS)[number]['key'], string>> = {}
  for (const option of STARTING_OPTIONS) {
    const { key } = option
    const requested = launch.startupOptions?.[key]
    if (requested === undefined) {
      continue
    }
    const value = resolveCompatibleStartingValue(options, key, requested)
    if (value === null) {
      continue
    }
    appliedTargets[key] = value
    await applyStartingOption(input, option, value)
  }
  const current = options.read().current
  for (const { key, label } of STARTING_OPTIONS) {
    const value = appliedTargets[key]
    if (value !== undefined && String(current[key]) !== value) {
      throw new Error(`${agentName} did not retain the selected ${label}: ${value}`)
    }
  }
}
