import { acpErrorDataWords } from '../transport/acp-errors'
import type { AcpAdvertisedEfforts, AcpDialect } from './acp-dialect'
import type { ModelInfo } from '../generated/acp-protocol.generated'
import { projectTraeHistoryFrame } from '../../trae/trae-history-projection'
import { traeAsyncTaskNotification } from './trae-async-tasks'
import { traeFormElicitationPresentation } from './trae-form-elicitation'
import { ACP_FORM_ELICITATION_METHOD } from '../requests/acp-form-elicitation'
import { isAcpUrlElicitation } from '../requests/acp-url-elicitation'

const REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

function familyEfforts(models: readonly ModelInfo[]): ReadonlyMap<string, AcpAdvertisedEfforts> {
  const variants = new Set(models.map((model) => model.modelId))
  return new Map(
    models.map((model) => [
      model.modelId,
      {
        efforts: REASONING_LEVELS.filter((effort) =>
          variants.has(`${model.modelId}/${effort}`)
        ).map((effort) => ({ value: effort, label: effort }))
      }
    ])
  )
}

export const TRAE_ACP_DIALECT: AcpDialect = {
  clientCapabilities: {
    elicitation: { form: {} },
    _meta: { jetbrains: { air: { version: 1, capabilities: ['asyncTasks'] } } }
  },
  notification: traeAsyncTaskNotification,
  request: (method, params) =>
    method === ACP_FORM_ELICITATION_METHOD && !isAcpUrlElicitation(params)
      ? traeFormElicitationPresentation(params)
      : undefined,
  turnScopedMessageIds: true,
  promptBusy: (error) =>
    error.message === 'an ACP prompt is already in progress' ||
    acpErrorDataWords(error.data) === 'an ACP prompt is already in progress' ||
    (error.code === -32003 &&
      typeof error.data === 'object' &&
      error.data !== null &&
      'reason' in error.data &&
      error.data.reason === 'session_busy'),
  sessionlessRequests: ['elicitation/create'],
  familyEfforts,
  historyProjection: projectTraeHistoryFrame,
  historyStartsWithAssistant: true,
  preferSessionModels: true,
  reapplyModelOnOpen: true
}
