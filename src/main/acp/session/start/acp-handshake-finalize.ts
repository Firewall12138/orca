import type { AcpHandshakeInput } from './acp-structured-handshake'
import type { StructuredAgentSessionProviderOpenResult } from '../../../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'
import type { AcpStructuredLane } from '../../journal/acp-structured-lane'
import type { acpReopenTakeover } from './acp-session-reopen-failure'
import type { AcpStructuredChild } from '../children/acp-structured-child'
import type { applyAcpHandshakePermissionMode } from '../../options/acp-live-permission-mode'
import { acpStartWarningRows } from './acp-start-warning-rows'
import { acpTurnsDialectDeps } from './acp-turns-dialect-deps'
import { notifyAcpAuthObserved } from '../../launch/acp-launch-invocation'
import { AcpStructuredTurns } from '../../turns/acp-structured-turns'
import { acpNoModelSelected } from '../../turns/acp-model-command'
import * as cursorSync from '../../options/acp-resume-cursor-sync'
import {
  acpDeferredPermissionHooks,
  deferAcpPermissionMode
} from '../../options/acp-deferred-permission-mode'
import { createAcpReadingControl } from '../acp-session-lane-slot'
import { acpKeepsSessionAfterLoss } from '../children/acp-structured-child'
import { bindAcpSessionCheckpoint } from '../acp-session-checkpoint'

export async function finalizeAcpHandshakeChild({
  input,
  started,
  liveLane,
  takeover,
  initialized,
  childStops,
  permissionOutcome,
  agentName,
  authSnapshot,
  now,
  assertStarting
}: {
  input: AcpHandshakeInput
  started: Awaited<ReturnType<AcpStructuredConnection['start']>>
  liveLane: AcpStructuredLane
  takeover: Awaited<ReturnType<typeof acpReopenTakeover>> | null
  initialized: Awaited<ReturnType<AcpStructuredConnection['initialize']>>
  childStops: NonNullable<AcpStructuredChild['childStops']>
  permissionOutcome: Awaited<ReturnType<typeof applyAcpHandshakePermissionMode>>
  agentName: string
  authSnapshot: AcpStructuredLaunch['authSnapshot']
  now: () => number
  assertStarting: () => void
}): Promise<StructuredAgentSessionProviderOpenResult> {
  const { acquire, deps, launch, connection, options, prompts, child, onSettled } = input
  const { spec, resume } = launch
  const deferredPermission = permissionOutcome.deferred
  const { link, resumeCursor } = await cursorSync.completeAcpHandshakeLink(input, started, takeover)
  assertStarting()
  const reading = liveLane
  child.unbindReadingControl = acquire.events?.bindReadingControl?.(
    createAcpReadingControl(connection, reading, input.lanes.setReadingPaused)
  )
  if (connection.exited || connection.closed) {
    throw new Error(connection.stderrTail() || `${spec.command} exited while starting`)
  }
  const warnings = acpStartWarningRows(launch, takeover, initialized, started.sessionId)
  if (warnings.length > 0) {
    reading.apply(warnings)
  }
  assertStarting()
  child.resumed = started.kind !== 'new'
  child.childStops = childStops
  child.lane = liveLane
  cursorSync.bindAcpResumeCursor(child, deps, resumeCursor)
  const steering = spec.dialect.sessionSteering
  const steeringSupported = steering?.supported(initialized) === true
  child.turns = new AcpStructuredTurns({
    steering: steeringSupported ? { sessionId: started.sessionId, protocol: steering } : undefined,
    connection,
    withdrawRequests: () => prompts.withdrawAll(),
    withdrawPromptRequests: (clientMessageId) => prompts.withdrawPrompt(clientMessageId),
    lane: liveLane,
    agentName,
    ...acpTurnsDialectDeps(launch, child, started.sessionId, now),
    now,
    settle: onSettled,
    sessionLost: input.onSessionLost,
    keepSessionAfterLoss: (error) => acpKeepsSessionAfterLoss(child, error),
    cancelGraceMs: deps.stopGraceMs,
    onCancelTimeout: input.onCancelTimeout,
    modelRefusal: (error) => acpNoModelSelected(spec.dialect, options, error)
  })
  bindAcpSessionCheckpoint(child, {
    launch,
    dataDirectory: deps.dataDirectory,
    sessionId: started.sessionId
  })
  if (deferredPermission !== undefined) {
    deferAcpPermissionMode(child, deferredPermission, acpDeferredPermissionHooks(child, deps))
  }
  if (takeover && resume) {
    input.poisoned?.clear(resume.sessionId)
  }
  notifyAcpAuthObserved(spec, true, launch, authSnapshot)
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
    ...((spec.dialect.steerCommand && options.hasSteerCommand) ||
    (steering?.live && steeringSupported)
      ? { steering: 'inject' as const }
      : {}),
    catalogListing: options.startListing(),
    ...(permissionOutcome.fellBackFromAuto ? { permissionFallback: 'ask' as const } : {})
  }
}
