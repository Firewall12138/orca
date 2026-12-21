import { resolveAcpVersionedSpec } from './acp-launch-version'
import { botToolsOffInstruction } from '../../bots/bot-launch-tools'
import { withSessionMcpToolsEnv } from '../../mcp-servers/session-mcp-tools'
import * as launchMcp from './acp-structured-launch-mcp'
import { overlayLaunchEnvironment } from '../../../shared/shell/launch/environment-overlay'

// Launch from durable record values for the working directory, pinned account and resume session.

import { agentSessionProviderHandleChainHead } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { StructuredAgentLaunchPartResolver } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import type * as contract from './acp-launch-contract'
import { homeBeforeFirstTurn } from './acp-launch-home-before-first-turn'
import { resolveAcpLaunchResume } from '../session/start/acp-session-reopen-failure'
import * as skillRoots from './acp-structured-launch-skill-roots'
import { linkedSkillsSection } from '../../native-chat/native-chat-skill-roots'
import { noteManagedServerUse } from '../../node-runtime/managed-runtime-release'
import {
  acpInstructionsWithVisuals,
  acpVisualsLaunch,
  canLoadAcpVisuals
} from './acp-visuals-instructions'
import { AgentSessionExecutionOptionsSchema } from '../../../shared/agent-session/options/protocol/agent-session-execution-options'
import { withAcpToolFreeFolder } from '../session/acp-tool-free-run'
export type { AcpToolFreeStore } from '../session/acp-tool-free-run'
export {
  acpProcessEnvironment,
  type AcpLaunchInvocation,
  type AcpLaunchInvocationDeps,
  type AcpLaunchSettings,
  type AcpStructuredLaunch,
  type AcpStructuredLaunchPartDeps
} from './acp-launch-invocation'
import {
  resolveAcpLaunchUserOverrides,
  withOpenCodeBackgroundCompactionEnv,
  type AcpStructuredLaunch,
  type AcpStructuredLaunchPartDeps
} from './acp-launch-invocation'

import { resolveAcpLaunchInvocation } from './acp-launch-invocation-resolution'
export { resolveAcpLaunchInvocation } from './acp-launch-invocation-resolution'

export function acpStructuredLaunchPart(
  agentSpec: contract.AcpLaunchSpec,
  deps: AcpStructuredLaunchPartDeps
): StructuredAgentLaunchPartResolver<AcpStructuredLaunch> {
  return withAcpToolFreeFolder(deps, async (basis, identity) => {
    const { record } = basis
    const movedHome = await homeBeforeFirstTurn(agentSpec, record, basis, deps.dataDirectory)
    const accountHome = movedHome ?? record.accountHome
    const invocation = await resolveAcpLaunchInvocation(agentSpec, accountHome, {
      chat: identity.sessionId,
      resolveEnvironment: basis.baseEnvironment,
      resolveLaunchEnv: () => basis.launchEnv(),
      resolveCommandSettings: basis.commandSettings,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: basis.launchDirectory,
      ...(deps.resolveCommand ? { resolveCommand: deps.resolveCommand } : {}),
      ...(deps.homePath ? { homePath: deps.homePath } : {}),
      ...(deps.inheritedEnv ? { inheritedEnv: deps.inheritedEnv } : {}),
      dataDirectory: deps.dataDirectory
    })
    const { env, envToDelete, command, prefixArgs, defaultEnv, spec } = invocation
    const { antigravityChatAuth } = invocation
    noteManagedServerUse(spec.agent, spec.managedRuntime, invocation.version)
    const cwd = await basis.launchDirectory()
    const visuals = canLoadAcpVisuals(spec, basis) ? await basis.visuals() : null
    const linked = await basis.linkedSkills()
    // Only a folder with skills: these agents read it once, so a later link reaches them as a list.
    const linkedRoot = linked.projects.length > 0 ? linked.root : null
    const roots = [...(visuals ? [visuals.skill] : []), ...(linkedRoot ? [linkedRoot] : [])]
    // PATH may have changed since chat creation; a kept-only reattach never runs the program.
    const versioned = await resolveAcpVersionedSpec(
      invocation,
      basis,
      { cwd, chat: identity.sessionId, wantVersion: roots.length > 0 },
      deps.probeVersion
    )
    const { probedVersion, launchedVersion, spec: effectiveSpec } = versioned
    const { userArgs, kept, fullAccess, allowUserOverrides } = await resolveAcpLaunchUserOverrides(
      invocation,
      basis,
      deps.resolveLaunchArgs,
      cwd
    )
    const inherited = deps.inheritedEnv ?? process.env
    const skill = await skillRoots.loadAcpSkillRoots(spec, deps, {
      sessionId: identity.sessionId,
      roots,
      visualsRoot: visuals?.skill ?? null,
      version: probedVersion,
      env,
      envToDelete,
      inherited
    })
    const loaded = skill?.loaded ?? []
    const skillLoaded = visuals && loaded.includes(visuals.skill) ? visuals : null
    const afterSkill = overlayLaunchEnvironment({ env, envToDelete }, process.platform, skill?.env)
    const mcp = await launchMcp.loadAcpLaunchMcpInputs(spec, basis, {
      cwd,
      env,
      envToDelete,
      inherited,
      launchedVersion
    })
    const { tools, toolsOff } = mcp
    const unloaded = linkedRoot && loaded.includes(linkedRoot) ? [] : linked.projects
    const own = await basis.instructions(linkedSkillsSection(linked.projects, unloaded))
    const delivered = await acpInstructionsWithVisuals(
      spec,
      deps,
      {
        sessionId: identity.sessionId,
        text: toolsOff ? [own, botToolsOffInstruction(toolsOff)].filter(Boolean).join('\n\n') : own,
        env: skillRoots.childEnvironmentView(afterSkill.env, inherited, afterSkill.envToDelete),
        cwd,
        version: probedVersion
      },
      visuals && !skillLoaded ? visuals : null
    )
    const instructions = delivered.launch
    const visualsLoaded =
      skillLoaded ?? (delivered.visuals || spec.sharedToolProcess?.deliverVisuals ? visuals : null)
    const withInstructions = overlayLaunchEnvironment(
      afterSkill,
      process.platform,
      instructions?.env
    )
    const launched = withOpenCodeBackgroundCompactionEnv(withInstructions, {
      agent: spec.agent,
      version: launchedVersion,
      backgroundCompaction: deps.backgroundCompaction,
      inherited
    })
    const { mcpServers, orcaMcpServerNames, toolsKey } = await launchMcp.resolveAcpLaunchMcpServers(
      spec,
      deps.dataDirectory,
      mcp,
      { cwd, env: launched.env, envToDelete: launched.envToDelete, inherited }
    )
    const head = agentSessionProviderHandleChainHead(record.providerHandleChain)
    // A load restores the conversation's own model, and a stale role there would stop the agent
    // before it opens; resumed chats apply their model through the session instead.
    const model = spec.launchesWithModel && !head ? record.options?.model : undefined
    const launchEffort = spec.launchesWithModel && !head ? record.options?.effort : undefined
    const launchContextSize =
      spec.launchesWithModel && !head ? record.options?.contextSize : undefined
    const startupOptions =
      spec.applyStartupOptions && !head
        ? AgentSessionExecutionOptionsSchema.parse(record.options ?? {})
        : undefined
    const visualsPack = acpVisualsLaunch(spec, instructions, visualsLoaded)
    const { cliDirs: additionalDirs } = visualsPack
    const args = [
      ...spec.args({
        fullAccess,
        pluginDirs: skill?.pluginDirs ?? [],
        model,
        additionalDirs,
        effort: launchEffort,
        contextSize: launchContextSize
      }),
      ...userArgs,
      ...(skill?.args ?? []),
      ...(instructions?.args ?? [])
    ]
    return {
      launch: {
        spec: effectiveSpec,
        sessionId: identity.sessionId,
        dataDirectory: deps.dataDirectory,
        ...(antigravityChatAuth ? { antigravityChatAuth } : {}),
        command,
        prefixArgs,
        ...(invocation.configuredProgram
          ? { configuredProgram: invocation.configuredProgram }
          : {}),
        ...(defaultEnv ? { defaultEnv } : {}),
        ...(invocation.authSnapshot ? { authSnapshot: invocation.authSnapshot } : {}),
        ...(invocation.isSettingsCurrent
          ? { isSettingsCurrent: invocation.isSettingsCurrent }
          : {}),
        args: [...prefixArgs, ...args],
        fullAccess,
        ...(allowUserOverrides ? {} : { allowUserOverrides: false }),
        ...visualsPack.fields,
        ...(mcpServers.length > 0 ? { mcpServers } : {}),
        orcaMcpServerNames,
        ...(tools.botId || basis.readOnly ? { botScopedMcp: true as const } : {}),
        ...(tools.hostMcpConfigAbsent && !tools.botId && !basis.readOnly
          ? { hostMcpConfigAbsent: true as const }
          : {}),
        ...(toolsKey ? { toolsKey } : {}),
        // A token this app's tool relay issued for this run ends with it, so the agent does too.
        ...(tools.appBound ? { appBoundGrants: true as const } : {}),
        ...(model ? { launchModel: model } : {}),
        ...(startupOptions ? { startupOptions } : {}),
        ...(record.options?.model || record.options?.effort || record.options?.contextSize
          ? {
              intendedOptions: {
                model: record.options.model,
                effort: record.options.effort,
                contextSize: record.options.contextSize
              }
            }
          : {}),
        ...(launchedVersion ? { version: launchedVersion } : {}),
        ...(launched.backgroundCompactionApplied !== undefined
          ? { backgroundCompactionApplied: launched.backgroundCompactionApplied }
          : {}),
        accountHome,
        ...(movedHome ? { launchedAccountHome: movedHome } : {}),
        ...(kept ? { kept } : {}),
        resume: await resolveAcpLaunchResume({
          agent: spec.agent,
          sessionId: identity.sessionId,
          dialect: spec.dialect,
          providerHandleChain: record.providerHandleChain,
          savedSession: deps.savedSession
        })
      },
      env: launchMcp.withDirectBridgedMcpEnv(
        spec,
        visualsPack.applyEnv(withSessionMcpToolsEnv(launched.env, tools))
      ),
      inheritedEnvToDelete: [
        ...launched.envToDelete,
        ...launchMcp.directBridgedMcpEnvToDelete(spec),
        ...visualsPack.envToDelete
      ]
    }
  })
}
