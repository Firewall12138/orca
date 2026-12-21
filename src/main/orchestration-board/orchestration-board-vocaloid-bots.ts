import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { listedAgentIds } from '../../shared/agent-launch/picker/agent-launch-picker-listing'
import { BOT_AGENTS } from '../../shared/bots/bot-agents'
import type { BotAgent } from '../../shared/bot-types'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import { BotLaunchSchema, type BotLaunch } from '../../shared/bots/bot-launch'
import { enabledVocaloidPresetNameSet } from '../../shared/orchestration-board/orchestration-bot-config'
import type { EngineSelection } from '../../shared/orchestration-board/orchestration-board-types'
import type { BotController } from '../bots/bot-controller'
import { detectInstalledAgentsWithShellPathHydration } from '../preflight/installed-agent-detection'
import { orchestrationBoardStore } from './orchestration-board-store'
import { VOCALOID_BOT_SPECS, type VocaloidBotSpec } from './orchestration-board-vocaloid-souls'

export type VocaloidProvisionResult = {
  created: string[]
  updated: string[]
  skipped: string[]
  errors: string[]
}

function resolveBotSoulPath(folderName: string): string {
  return join(homedir(), '.orca', 'bots', folderName, 'SOUL.md')
}

function buildSpecLaunch(input: {
  model?: string
  effort?: string
  contextSize?: string
}): BotLaunch | undefined {
  const model = input.model?.trim() || undefined
  const effort = input.effort?.trim() || undefined
  const contextSize = input.contextSize?.trim() || undefined
  if (!model && !effort && !contextSize) {
    return undefined
  }
  const options: Record<string, string> = {
    ...(effort ? { effort } : {}),
    ...(contextSize ? { contextSize } : {})
  }
  const candidate: BotLaunch = {
    ...(model ? { model } : {}),
    ...(Object.keys(options).length > 0 ? { options } : {})
  }
  return BotLaunchSchema.safeParse(candidate).success ? candidate : undefined
}

const BOT_AGENT_SET = new Set<string>(BOT_AGENTS)

export function resolveVocaloidSpecTarget(
  spec: VocaloidBotSpec,
  installedAgents: ReadonlySet<string>,
  overrideEngine?: EngineSelection
): { agent: BotAgent; launch: BotLaunch | undefined } {
  const desiredAgent: BotAgent =
    overrideEngine && BOT_AGENT_SET.has(overrideEngine.agent)
      ? (overrideEngine.agent as BotAgent)
      : spec.agent
  const desiredLaunch = overrideEngine
    ? buildSpecLaunch({
        model: overrideEngine.model,
        effort: overrideEngine.effort,
        contextSize: overrideEngine.contextSize
      })
    : buildSpecLaunch(spec)
  if (installedAgents.size === 0 || installedAgents.has(desiredAgent)) {
    return { agent: desiredAgent, launch: desiredLaunch }
  }
  const fallback =
    listedAgentIds({ detected: installedAgents }).find(
      (candidate) => BOT_AGENT_SET.has(candidate) && installedAgents.has(candidate)
    ) ?? BOT_AGENTS.find((candidate) => installedAgents.has(candidate))
  if (fallback) {
    return { agent: fallback as BotAgent, launch: undefined }
  }
  return { agent: desiredAgent, launch: desiredLaunch }
}

async function readTextSafe(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return ''
  }
}

export async function provisionVocaloidBots(
  bots: BotController | undefined,
  options: { overwriteSouls?: boolean; allowedNames?: ReadonlySet<string> } = {}
): Promise<VocaloidProvisionResult> {
  const result: VocaloidProvisionResult = { created: [], updated: [], skipped: [], errors: [] }
  if (!bots) {
    result.errors.push('BotController unavailable')
    return result
  }
  const existingByName = new Map(bots.list().map((bot) => [bot.name.trim().toLowerCase(), bot]))
  const installedList = await detectInstalledAgentsWithShellPathHydration().catch(
    () => [] as string[]
  )
  const installedAgents = new Set(installedList)
  const boardState = await orchestrationBoardStore.getState().catch(() => null)
  const rosterById = new Map((boardState?.vocaloidRoster ?? []).map((slot) => [slot.id, slot]))
  const allowedNames = options.allowedNames ?? enabledVocaloidPresetNameSet(boardState?.botConfig)
  for (const spec of VOCALOID_BOT_SPECS) {
    const key = spec.name.trim().toLowerCase()
    if (!allowedNames.has(key)) {
      result.skipped.push(spec.name)
      continue
    }
    const existing = existingByName.get(key)
    const rosterSlot = rosterById.get(spec.rosterId)
    const target = resolveVocaloidSpecTarget(spec, installedAgents, rosterSlot?.defaultEngine)
    const launch = target.launch
    if (!existing) {
      try {
        const created = await bots.create({
          name: spec.name,
          agent: target.agent,
          avatarColor: spec.avatarColor,
          ...(launch ? { launch } : {})
        })
        const folder = created.folder || botFolderName(created.name)
        const soulPath = resolveBotSoulPath(folder)
        await mkdir(join(homedir(), '.orca', 'bots', folder), { recursive: true })
        await writeFile(soulPath, `${spec.soul}\n`, 'utf8')
        result.created.push(spec.name)
      } catch (error) {
        result.errors.push(
          `${spec.name}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
      continue
    }
    const folder = existing.folder || botFolderName(existing.name)
    const soulPath = resolveBotSoulPath(folder)
    const currentSoul = await readTextSafe(soulPath)
    const isPlaceholder = currentSoul.trim().length < 220 || currentSoul.includes('help debug')
    const launchChanged =
      Boolean(options.overwriteSouls) &&
      (existing.agent !== target.agent ||
        JSON.stringify(existing.launch ?? null) !== JSON.stringify(launch ?? null))
    const needsMetadataSync =
      existing.paused ||
      (!existing.launch && launch !== undefined) ||
      launchChanged ||
      Boolean(options.overwriteSouls)
    if (options.overwriteSouls || isPlaceholder || needsMetadataSync) {
      try {
        if (existing.paused || (!existing.launch && launch !== undefined) || launchChanged) {
          await bots.update(existing.id, {
            paused: false,
            ...(launchChanged ? { agent: target.agent, launch: launch ?? null } : {}),
            ...(!launchChanged && !existing.launch && launch ? { launch } : {})
          })
        }
        if (options.overwriteSouls || isPlaceholder) {
          await mkdir(join(homedir(), '.orca', 'bots', folder), { recursive: true })
          await writeFile(soulPath, `${spec.soul}\n`, 'utf8')
        }
        result.updated.push(spec.name)
      } catch (error) {
        result.errors.push(
          `${spec.name}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    } else {
      result.skipped.push(spec.name)
    }
  }
  return result
}
