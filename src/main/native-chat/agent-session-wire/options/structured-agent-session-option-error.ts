import { AGENT_SESSION_FAILURE_COPY } from '../../../../shared/agent-session/failures/agent-session-failure-copy'
import {
  providerDiagnostic,
  providerDiagnosticOf,
  withProviderDiagnostic,
  type SubmissionRejectionFact
} from '../../../../shared/agent-session/failures/agent-session-failure'

/** Option validation failed before the provider session was mutated. */
export class AgentSessionOptionRejectedError extends Error {
  constructor(
    cause: unknown,
    /** providerStarting means the value is valid but cannot be applied yet. */
    readonly refusalReason: 'optionRejected' | 'providerStarting' = 'optionRejected',
    readonly rejection?: SubmissionRejectionFact
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'AgentSessionOptionRejectedError'
    const detail = providerDiagnosticOf(cause) ?? providerDiagnostic(this.message, 'person')
    if (detail) {
      withProviderDiagnostic(this, detail)
    }
  }
}

export function isAgentSessionOptionRejectedError(
  error: unknown
): error is AgentSessionOptionRejectedError {
  return error instanceof Error && error.name === 'AgentSessionOptionRejectedError'
}

export class ClaudeEffortValidationError extends AgentSessionOptionRejectedError {
  constructor() {
    super(AGENT_SESSION_FAILURE_COPY.claudeEffortInvalid)
  }
}
