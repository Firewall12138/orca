import { acpErrorDataWords, type AcpAgentError } from '../transport/acp-errors'
import type { AcpDialect } from './acp-dialect'
import type {
  StructuredAgentListedSelection,
  StructuredAgentSwitchedEffort
} from '../../native-chat/agent-session-wire/providers/structured-agent-definition'
import { projectTraeHistoryFrame } from '../../trae/trae-history-projection'
import { traeAsyncTaskNotification } from './trae-async-tasks'
import { traeFormElicitationPresentation } from './trae-form-elicitation'
import {
  clampTraeEffort,
  parseTraeCompositeModelId,
  TRAE_MODEL_VARIANT_FAMILIES
} from './trae-model-families'
import { ACP_FORM_ELICITATION_METHOD } from '../requests/acp-form-elicitation'
import { isAcpUrlElicitation } from '../requests/acp-url-elicitation'

const traeListedFamilySelection: StructuredAgentListedSelection = (options, listed) => {
  const raw = options.model ?? ''
  const parsed = parseTraeCompositeModelId(raw)
  const match =
    raw && parsed.base !== raw && !listed.some((m) => m.id === raw)
      ? listed.find((m) => m.id === parsed.base)
      : undefined
  if (!match) {
    return null
  }
  const effort = clampTraeEffort(
    options.effort ?? parsed.effort,
    match.efforts.map((c) => c.value)
  )
  return {
    ...options,
    model: match.id,
    ...(effort ? { effort } : {}),
    ...(parsed.contextSize === 'max' ? { contextSize: options.contextSize ?? 'max' } : {})
  }
}

const traeSwitchedEffort: StructuredAgentSwitchedEffort = (recorded, row) => {
  const parsed = parseTraeCompositeModelId(recorded)
  const supported = row.efforts.map((c) => c.value)
  return parsed.effort && supported.length > 0
    ? clampTraeEffort(parsed.effort, supported)
    : undefined
}

function promptErrorDetail(error: AcpAgentError): string {
  const dataMessage =
    typeof error.data === 'object' && error.data !== null && 'message' in error.data
      ? error.data.message
      : undefined
  const detail =
    acpErrorDataWords(error.data) ??
    (typeof dataMessage === 'string' && dataMessage.trim() ? dataMessage : error.message)
  return `${detail || 'TRAE request failed'} (ACP ${error.code})`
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
  modelVariantFamilies: TRAE_MODEL_VARIANT_FAMILIES,
  effortChangesModel: true,
  listedSelection: traeListedFamilySelection,
  switchedEffort: traeSwitchedEffort,
  promptErrorDetail,
  historyProjection: projectTraeHistoryFrame,
  historyStartsWithAssistant: true,
  preferSessionModels: true,
  reapplyModelOnOpen: true
}
