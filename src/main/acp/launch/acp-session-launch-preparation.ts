import type { StructuredAgentSessionAcquireInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AcpStructuredSessionAdapterDeps } from '../session/acp-structured-session-adapter-deps'
import type { AcpStructuredLaunch } from './acp-structured-launch-resolution'
import { agentSessionProviderHandleKey } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { restartPreparationGuard } from '../session/start/acp-restart-account'
import { prepareAcpLaunch, preparationFailureFor } from './acp-structured-launch-preparation'

export async function prepareAcpStructuredLaunch(
  deps: Pick<
    AcpStructuredSessionAdapterDeps,
    'resolveLaunch' | 'dataDirectory' | 'prepareWorkspaceTrust'
  >,
  acquire: Pick<
    StructuredAgentSessionAcquireInput,
    'identity' | 'spawnToken' | 'permissionMode' | 'signal' | 'restartAccountCurrent'
  >,

  closedBeforeSpawn: () => void
): Promise<AcpStructuredLaunch> {
  const resolveLaunch = () =>
    deps.resolveLaunch({
      identity: acquire.identity,
      spawnToken: acquire.spawnToken,
      ...(acquire.permissionMode ? { permissionMode: acquire.permissionMode } : {})
    })
  let launch = await prepareAcpLaunch(
    resolveLaunch,
    closedBeforeSpawn,
    restartPreparationGuard(acquire)
  )
  try {
    if (launch.kept !== 'only' && deps.prepareWorkspaceTrust) {
      await deps.prepareWorkspaceTrust(launch, closedBeforeSpawn)
      closedBeforeSpawn()
    }
    const preparation = await launch.spec.prepareLaunch?.({
      launch,
      dataDirectory: deps.dataDirectory,
      signal: acquire.signal,
      assertCurrent: closedBeforeSpawn
    })
    closedBeforeSpawn()
    if (preparation) {
      launch = { ...launch, args: preparation.args }
    }
    if (!launch.resume || (!preparation?.resume && !launch.spec.prepareResume)) {
      return launch
    }
    const prepared =
      preparation?.resume ??
      (await launch.spec.prepareResume?.({
        launch,
        prefixArgs: launch.prefixArgs,
        sessionId: launch.resume.sessionId,
        model: launch.intendedOptions?.model,
        effort: launch.intendedOptions?.effort,
        dataDirectory: deps.dataDirectory,
        signal: acquire.signal,
        assertCurrent: closedBeforeSpawn
      }))
    closedBeforeSpawn()
    return prepared
      ? {
          ...launch,
          resume: {
            ...launch.resume,
            ...prepared,
            ...(prepared.sessionId !== launch.resume.sessionId
              ? { forkedFromKey: launch.resume.key }
              : {}),
            key: agentSessionProviderHandleKey({
              transport: 'acp',
              agent: launch.spec.agent,
              nativeId: prepared.sessionId
            })
          }
        }
      : launch
  } catch (error) {
    void launch.release?.().catch(() => undefined)
    return preparationFailureFor(closedBeforeSpawn)(error)
  }
}
