import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { runAgentModelCatalogListing } from '../native-chat/agent-model-catalog/agent-model-catalog-probe-runner'
import { readTraeHarnessModels, selectedTraeHarnessModel } from './trae-harness-model'
import { prepareTraeHarnessResume } from './trae-harness-resume'
import { traeConfigurationArgs } from './trae-launch-configuration'
import { clampTraeEffort } from '../acp/acp-dialects/trae-model-families'

function configArgument(key: string, value: string): string[] {
  return ['-c', `${key}=${JSON.stringify(value)}`]
}

function withoutBackendVariant(args: readonly string[]): string[] {
  const result: string[] = []
  const assignment = /^model_backend_variant\s*=/
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if ((arg === '-c' || arg === '--config') && assignment.test(args[index + 1] ?? '')) {
      index += 1
    } else if (
      !/^--config=model_backend_variant\s*=/.test(arg) &&
      !/^-cmodel_backend_variant\s*=/.test(arg)
    ) {
      result.push(arg)
    }
  }
  return result
}

export const prepareTraeSessionLaunch: NonNullable<AcpLaunchSpec['prepareLaunch']> = async ({
  launch,
  dataDirectory,
  signal,
  assertCurrent
}) => {
  const { model, effort, contextSize } = launch.intendedOptions ?? {}
  let resumeModel = model
  assertCurrent()
  if (!model && !launch.resume) {
    return effort
      ? { args: [...launch.args, ...configArgument('model_reasoning_effort', effort)] }
      : undefined
  }
  const listing = await runAgentModelCatalogListing(
    { ...launch, args: [...traeConfigurationArgs(launch), 'debug', 'models'] },
    { site: 'trae-launch-models', signal }
  )
  assertCurrent()
  const models = readTraeHarnessModels(listing)
  let args = [...launch.args]
  if (model) {
    const original = selectedTraeHarnessModel(models, model)
    const variants = original.model.business_metadata?.variants
    const unsupportedMax = variants?.max_key === null
    const selector = unsupportedMax
      ? (variants?.standard_key ?? original.model.config_name ?? original.model.slug)
      : contextSize === 'max'
        ? variants?.max_key
        : variants?.standard_key
    if (contextSize === 'max' && !selector && !unsupportedMax) {
      throw new Error(`TRAE did not report a Max context selector for ${model}`)
    }
    if (unsupportedMax) {
      args = [
        ...withoutBackendVariant(args),
        ...configArgument('model_backend_variant', 'standard')
      ]
    }
    const selected =
      selector && (unsupportedMax || contextSize)
        ? selectedTraeHarnessModel(models, selector)
        : original
    resumeModel = selected.selector
    const provider = selected.model.model_provider_id
    if (!provider) {
      throw new Error(`TRAE did not report the provider for ${model}`)
    }
    const requestedEffort = effort ?? original.effort
    const levels = selected.model.supported_reasoning_levels?.map((level) => level.effort) ?? []
    const selectedEffort = requestedEffort
      ? levels.length > 0
        ? clampTraeEffort(requestedEffort, levels)
        : requestedEffort
      : undefined
    args.push(
      ...configArgument('model_provider', provider),
      ...configArgument('model', selected.selector),
      ...(selected.backendVariant
        ? configArgument('model_backend_variant', selected.backendVariant)
        : []),
      ...(selectedEffort ? configArgument('model_reasoning_effort', selectedEffort) : [])
    )
  } else if (effort) {
    args.push(...configArgument('model_reasoning_effort', effort))
  }
  const resume = launch.resume
    ? await prepareTraeHarnessResume(
        {
          launch: { ...launch, args },
          prefixArgs: launch.prefixArgs,
          sessionId: launch.resume.sessionId,
          model: resumeModel,
          effort,
          dataDirectory,
          signal,
          assertCurrent
        },
        models
      )
    : undefined
  assertCurrent()
  return { args, ...(resume ? { resume } : {}) }
}
