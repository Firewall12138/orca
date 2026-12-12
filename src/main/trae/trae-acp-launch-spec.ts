import { join } from 'node:path'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { TRAE_ACP_DIALECT } from '../acp/acp-dialects/trae-dialect'
import { clampTraeEffort, parseTraeCompositeModelId } from '../acp/acp-dialects/trae-model-families'
import { resolveTraeCliHome } from './trae-cli-home'
import { inferTraeModelEfforts } from './trae-model-catalog'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  directoryTranscriptImport,
  resumeInvocationFromOptions,
  type StructuredAgentSessionHistory
} from '../native-chat/conversation-adoption/structured-agent-cli-conversations'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { prepareTraeHarnessResume } from './trae-harness-resume'
import { captureTraeClosedCheckpoint, validateTraeResumeCheckpoint } from './trae-resume-checkpoint'

const TRAE_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['trae'],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: (args) =>
    resumeInvocationFromOptions(args, {
      targetless: ['--last'],
      markers: ['resume', '--resume', '--session-id']
    })
}

function formatTomlScalar(value: string): string {
  return JSON.stringify(value)
}

export function buildTraeAcpLaunchArgs(input: {
  model?: string
  effort?: string
  contextSize?: string
}): string[] {
  const configArgs: string[] = []
  const rawModel = input.model?.trim() || undefined
  let baseModel = rawModel
  let resolvedEffort = input.effort?.trim() || undefined
  let resolvedVariant =
    input.contextSize === 'max' || input.contextSize === 'standard' ? input.contextSize : undefined

  if (baseModel) {
    const parsed = parseTraeCompositeModelId(baseModel)
    baseModel = parsed.base
    if (parsed.effort) {
      resolvedEffort ??= parsed.effort
    }
    if (parsed.contextSize === 'max') {
      resolvedVariant ??= 'max'
    }
    if (baseModel.endsWith('__max')) {
      baseModel = baseModel.slice(0, -'__max'.length)
      resolvedVariant ??= 'max'
    }
    if (baseModel) {
      configArgs.push('-c', `model=${formatTomlScalar(baseModel)}`)
      if (resolvedEffort) {
        const supported = inferTraeModelEfforts(baseModel).map((entry) => entry.value)
        resolvedEffort =
          supported.length > 0 ? clampTraeEffort(resolvedEffort, supported) : undefined
      }
    }
  }
  if (resolvedVariant) {
    configArgs.push('-c', `model_backend_variant=${formatTomlScalar(resolvedVariant)}`)
  }
  if (resolvedEffort) {
    configArgs.push('-c', `model_reasoning_effort=${formatTomlScalar(resolvedEffort)}`)
  }
  return [...configArgs, 'acp', 'serve']
}

export const TRAE_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'trae',
  command: 'traecli',
  args: ({ model, effort, contextSize }) => buildTraeAcpLaunchArgs({ model, effort, contextSize }),
  launchesWithModel: true,
  applyStartupOptions: true,
  env: {},
  dialect: TRAE_ACP_DIALECT,
  prepareResume: prepareTraeHarnessResume,
  captureClosedCheckpoint: captureTraeClosedCheckpoint,
  validateResumeCheckpoint: validateTraeResumeCheckpoint,
  historyCatchUp: 'user-message-id',
  loginCommand: agentSessionSetupFor('trae')?.loginCommand ?? [],
  account: directoryAccountBinding('TRAECLI_HOME', (homePath, env) =>
    resolveTraeCliHome(env, homePath)
  ),
  installDirectories: ({ homePath }) => [join(homePath, '.local', 'bin')],
  minimumVersions: ['0.216.0'],
  permissionModeConfig: {
    values: { ask: 'default', auto: 'auto', 'full-access': 'bypass_permissions' }
  },
  modelDiscovery: {
    kind: 'session',
    inPrivateFolder: true,
    listingNamesConfiguredModel: true,
    discardSession: ({ sessionId, runAgent }) =>
      runAgent(['delete', '--force', sessionId]).then(() => undefined)
  },
  instructions: {
    eachStart: true,
    launch: async ({ text }) => ({
      sessionParameters: {
        systemPrompt: { mode: 'append', content: [{ type: 'text', text }] }
      },
      sessionParametersOnReopen: true
    })
  },
  compaction: true,
  compactionInstructions: true,
  transcriptImport: directoryTranscriptImport({
    conversationStore: ({ accountHomePath }) => join(accountHomePath, 'sessions'),
    accountHomeCandidates: ({ selectedAccountHomePath }) => [selectedAccountHomePath],
    findTranscript: ({ providerSessionId, store, strictErrors }) =>
      resolveSessionFilePath('codex', providerSessionId, {
        codexSessionsDirs: [store],
        strictErrors
      })
  }),
  sessionHistory: TRAE_SESSION_HISTORY,
  keepsEverySession: true
}
