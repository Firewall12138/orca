import type { StructuredAgentSessionAcquireInput } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionProviderOpenResult } from '../../../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import type { AcpStructuredLane } from '../../journal/acp-structured-lane'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'
import type { AcpStructuredOptions } from '../../options/acp-structured-options'
import type { AcpStructuredPrompts } from '../../requests/acp-structured-prompts'
import type { AcpStructuredSessionAdapterDeps } from '../acp-structured-session-adapter-deps'
import { AcpStructuredTurns } from '../../turns/acp-structured-turns'
import type { AcpStructuredTurnsDeps } from '../../turns/acp-turn-dispatch-contract'
import { acpNoModelSelected } from '../../turns/acp-model-command'
import { bindAcpResumeCursor, completeAcpHandshakeLink } from '../../options/acp-resume-cursor-sync'
import {
  acpDeferredPermissionHooks,
  deferAcpPermissionMode
} from '../../options/acp-deferred-permission-mode'
import { createAcpReadingControl } from '../acp-session-lane-slot'
import type { AcpStructuredChild } from '../children/acp-structured-child'
import { acpStartWarningRows } from './acp-start-warning-rows'
import { bindAcpSessionCheckpoint } from '../acp-session-checkpoint'
import type { acpReopenTakeover } from './acp-session-reopen-failure'

export async function finalizeAcpHandshakeChild(input: {
  acquire: StructuredAgentSessionAcquireInput
  signal: AbortSignal
  deps: AcpStructuredSessionAdapterDeps
  launch: AcpStructuredLaunch
  connection: AcpStructuredConnection
  options: AcpStructuredOptions
  prompts: AcpStructuredPrompts
  child: AcpStructuredChild
  liveLane: AcpStructuredLane
  started: Awaited<ReturnType<AcpStructuredConnection['start']>>
  initialized: Awaited<ReturnType<AcpStructuredConnection['initialize']>>
  takeover: Awaited<ReturnType<typeof acpReopenTakeover>> | null
  childStops: NonNullable<AcpStructuredChild['childStops']>
  deferredPermission: Parameters<typeof deferAcpPermissionMode>[1] | undefined
  agentName: string
  authSnapshot: ReturnType<NonNullable<AcpStructuredLaunch['spec']['captureAuthSnapshot']>>
  now: () => number
  assertStarting: () => void
  setReadingPaused?: (paused: boolean) => void
  onSettled: AcpStructuredTurnsDeps['settle']
  onSessionLost: AcpStructuredTurnsDeps['sessionLost']
  poisoned?: { has: (id: string) => boolean; clear: (id: string) => void }
  onCancelTimeout?: AcpStructuredTurnsDeps['onCancelTimeout']
}): Promise<StructuredAgentSessionProviderOpenResult> {
  const { acquire, deps, launch, connection, options, prompts, child, liveLane, started } = input
  const { spec, resume } = launch
  const { link, resumeCursor } = await completeAcpHandshakeLink(
    { acquire, signal: input.signal, deps, launch, connection, options },
    started,
    input.takeover
  )
  input.assertStarting()
  child.unbindReadingControl = acquire.events?.bindReadingControl?.(
    createAcpReadingControl(connection, liveLane, input.setReadingPaused)
  )
  if (connection.exited || connection.closed) {
    throw new Error(connection.stderrTail() || `${spec.command} exited while starting`)
  }
  const warnings = acpStartWarningRows(launch, input.takeover, input.initialized, started.sessionId)
  if (warnings.length > 0) {
    liveLane.apply(warnings)
  }
  input.assertStarting()
  child.resumed = started.kind !== 'new'
  child.childStops = input.childStops
  child.lane = liveLane
  bindAcpResumeCursor(child, deps, resumeCursor)
  child.turns = new AcpStructuredTurns({
    steeringSessionId: spec.dialect.sessionSteering?.(input.initialized)
      ? started.sessionId
      : undefined,
    connection,
    withdrawRequests: () => prompts.withdrawAll(),
    withdrawPromptRequests: (clientMessageId) => prompts.withdrawPrompt(clientMessageId),
    lane: liveLane,
    agentName: input.agentName,
    dialect: spec.dialect,
    compactCommand: spec.dialect.compactCommand,
    now: input.now,
    settle: input.onSettled,
    sessionLost: input.onSessionLost,
    keepSessionAfterLoss: (error) =>
      !child.resumed && spec.dialect.sessionLossNeedsResume?.(error) === true,
    cancelGraceMs: deps.stopGraceMs,
    onCancelTimeout: input.onCancelTimeout,
    modelRefusal: (error) => acpNoModelSelected(spec.dialect, options, error)
  })
  bindAcpSessionCheckpoint(child, {
    launch,
    dataDirectory: deps.dataDirectory,
    sessionId: started.sessionId
  })
  if (input.deferredPermission !== undefined) {
    deferAcpPermissionMode(child, input.deferredPermission, acpDeferredPermissionHooks(child, deps))
  }
  if (input.takeover && resume) {
    input.poisoned?.clear(resume.sessionId)
  }
  spec.onAuthObserved?.(true, { ...launch, authSnapshot: input.authSnapshot })
  return {
    ...(link.origin === 'resumed' &&
    resume?.forkedFromKey &&
    link.handle.nativeId === resume.sessionId
      ? {
          link: { ...link, origin: 'forked' as const, forkedFromKey: resume.forkedFromKey },
          newConversation: false
        }
      : { link }),
    reportedOptions: options.observedCurrent(child.permissionModes),
    catalogListing: options.startListing()
  }
}
