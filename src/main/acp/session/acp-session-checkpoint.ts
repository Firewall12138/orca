import { isAcpReadySession, type AcpStructuredChild } from './children/acp-structured-child'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import type { AcpStructuredSession } from './acp-structured-session-contract'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import type { AcpStructuredLaunch } from '../launch/acp-structured-launch-resolution'

import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'

export type AcpSessionLaunchHooks = { prepareLaunch?: AcpSessionLaunchPreparation }

/** Resolve process-level selections after account preparation, including resume alignment. */
export type AcpSessionLaunchPreparation = (input: {
  launch: AcpStructuredLaunch
  dataDirectory: string
  signal?: AbortSignal
  assertCurrent: () => void
}) => Promise<
  | {
      args: string[]
      resume?: { sessionId: string; historySessionId?: string; resumePreference?: 'resume' }
    }
  | undefined
>

export type AcpResumePreparationInput = {
  launch: ProviderProcessLaunch
  prefixArgs: readonly string[]
  sessionId: string
  model?: string
  effort?: string
  dataDirectory: string
  signal?: AbortSignal
  assertCurrent: () => void
}

export type AcpClosedCheckpointInput = Pick<
  AcpResumePreparationInput,
  'launch' | 'dataDirectory' | 'sessionId'
>

export async function openAcpWithCheckpoint(
  connection: AcpStructuredConnection,
  params: Parameters<AcpStructuredConnection['start']>[0],
  received: Parameters<AcpStructuredConnection['start']>[1],
  context: { launch: AcpStructuredLaunch; dataDirectory: string },
  start: AcpStructuredConnection['start'] = (params, received) => connection.start(params, received)
) {
  const opened = await start(params, received)
  const validate = context.launch.spec.validateResumeCheckpoint
  if (
    opened.kind === 'resume' &&
    validate &&
    !(await validate({
      ...context,
      sessionId: opened.sessionId
    }))
  ) {
    return start({ ...params, resumePreference: 'load' }, received)
  }
  return opened
}

/** Never reuse a native file unless every admitted journal write was committed before its close. */
export async function prepareAcpSessionCheckpoint(
  session: AcpStructuredSession
): Promise<(() => Promise<void>) | null> {
  if (
    !session.prepareClosedCheckpoint ||
    session.journalClosed !== null ||
    session.turns.running ||
    !session.lane.checkpointReady ||
    !session.events?.written
  ) {
    return null
  }
  const written = await withTimeout(session.events.written(), 1_000, null)
  if (!written?.ok || !session.lane.checkpointReady) {
    return null
  }
  return withTimeout(session.prepareClosedCheckpoint(), 1_000, null)
}

export async function commitAcpSessionCheckpoint(commit: (() => Promise<void>) | null) {
  if (commit) {
    await withTimeout(commit(), 1_000, undefined)
  }
}

export function bindAcpSessionCheckpoint(
  session: AcpStructuredChild,
  input: { launch: AcpStructuredLaunch; dataDirectory: string; sessionId: string }
): asserts session is AcpStructuredSession & AcpStructuredChild {
  if (!isAcpReadySession(session)) {
    throw new Error('ACP session did not open')
  }
  const checkpoint = input.launch.spec.captureClosedCheckpoint
  if (checkpoint) {
    session.prepareClosedCheckpoint = () => checkpoint(input)
  }
}
