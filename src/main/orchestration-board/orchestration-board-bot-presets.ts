import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isBotHiddenByBoardConfig,
  isVocaloidPresetBotName,
  normalizeOrchestrationBotConfig
} from '../../shared/orchestration-board/orchestration-bot-config'
import type {
  OrchestrationBoardState,
  OrchestrationBotConfig
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { orchestrationBoardStore } from './orchestration-board-store'
import {
  provisionVocaloidBots,
  type VocaloidProvisionResult
} from './orchestration-board-vocaloid-bots'

export function detectLegacyVocaloidPresetUsage(raw: Partial<OrchestrationBoardState>): boolean {
  const hasBoardData =
    Boolean(raw.requirements?.length) ||
    Boolean(raw.bigTasks?.length) ||
    Boolean(raw.subtasks?.length) ||
    Boolean(raw.feishu?.appId?.trim())
  if (hasBoardData) {
    return true
  }
  const botsRoot = join(homedir(), '.orca', 'bots')
  return (
    existsSync(join(botsRoot, 'miku')) ||
    existsSync(join(botsRoot, 'teto')) ||
    existsSync(join(botsRoot, 'gumi'))
  )
}

export async function syncVocaloidBotsVisibilityAndPausedState(
  runtime: OrcaRuntimeService | undefined,
  rawConfig?: Partial<OrchestrationBotConfig> | null
): Promise<string[]> {
  const bots = runtime?.bots
  if (!bots) {
    return []
  }
  const config = normalizeOrchestrationBotConfig(rawConfig)
  const touched: string[] = []
  for (const bot of bots.list()) {
    if (!isVocaloidPresetBotName(bot.name)) {
      continue
    }
    const shouldPause = isBotHiddenByBoardConfig(bot, config)
    if (Boolean(bot.paused) !== shouldPause) {
      await bots.update(bot.id, { paused: shouldPause }).catch(() => undefined)
      touched.push(bot.name)
    }
  }
  // Notify both Desktop and paired Mobile apps so `bots.list` reflects visibility changes at once.
  runtime?.notifyBotsChanged?.({ kinds: ['bot'] })
  return touched
}

export async function setVocaloidPresetEnabled(
  runtime: OrcaRuntimeService | undefined,
  enabled: boolean
): Promise<{
  state: OrchestrationBoardState
  provision?: VocaloidProvisionResult
  pausedNames: string[]
}> {
  const nextState = await orchestrationBoardStore.mutate((prev) => {
    const config = normalizeOrchestrationBotConfig(prev.botConfig)
    return {
      ...prev,
      botConfig: {
        ...config,
        vocaloidPresetEnabled: enabled,
        hideVocaloidPresetBots: !enabled
      }
    }
  })
  if (enabled) {
    const provision = await provisionVocaloidBots(runtime?.bots, { overwriteSouls: false })
    const touched = await syncVocaloidBotsVisibilityAndPausedState(runtime, nextState.botConfig)
    return { state: nextState, provision, pausedNames: touched }
  }
  const pausedNames = await syncVocaloidBotsVisibilityAndPausedState(runtime, nextState.botConfig)
  return { state: nextState, pausedNames }
}

export async function setVocaloidPresetHidden(
  runtime: OrcaRuntimeService | undefined,
  hidden: boolean
): Promise<{
  state: OrchestrationBoardState
  affectedNames: string[]
}> {
  const nextState = await orchestrationBoardStore.mutate((prev) => {
    const config = normalizeOrchestrationBotConfig(prev.botConfig)
    return {
      ...prev,
      botConfig: {
        ...config,
        hideVocaloidPresetBots: hidden
      }
    }
  })
  const affectedNames = await syncVocaloidBotsVisibilityAndPausedState(runtime, nextState.botConfig)
  return { state: nextState, affectedNames }
}

export async function setVocaloidExpansionBots(
  runtime: OrcaRuntimeService | undefined,
  enabledExpansionBotIds: readonly string[]
): Promise<{
  state: OrchestrationBoardState
  provision?: VocaloidProvisionResult
  affectedNames: string[]
}> {
  const nextState = await orchestrationBoardStore.mutate((prev) => {
    const config = normalizeOrchestrationBotConfig(prev.botConfig)
    return {
      ...prev,
      botConfig: normalizeOrchestrationBotConfig({
        ...config,
        enabledExpansionBotIds: [...enabledExpansionBotIds]
      })
    }
  })
  const nextConfig = normalizeOrchestrationBotConfig(nextState.botConfig)
  let provision: VocaloidProvisionResult | undefined
  if (nextConfig.vocaloidPresetEnabled && !nextConfig.hideVocaloidPresetBots) {
    provision = await provisionVocaloidBots(runtime?.bots, { overwriteSouls: false })
  }
  const affectedNames = await syncVocaloidBotsVisibilityAndPausedState(runtime, nextConfig)
  return { state: nextState, provision, affectedNames }
}

export async function removeVocaloidPresetBots(
  runtime: OrcaRuntimeService | undefined,
  deleteFolder = false
): Promise<{
  state: OrchestrationBoardState
  removed: string[]
  errors: string[]
}> {
  const removed: string[] = []
  const errors: string[] = []
  const removedIds = new Set<string>()
  const bots = runtime?.bots
  if (bots) {
    for (const bot of bots.list()) {
      if (!isVocaloidPresetBotName(bot.name)) {
        continue
      }
      try {
        await bots.delete({ botId: bot.id, deleteFolder })
        removed.push(bot.name)
        removedIds.add(bot.id)
      } catch (error) {
        errors.push(`${bot.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  const nextState = await orchestrationBoardStore.mutate((prev) => {
    const config = normalizeOrchestrationBotConfig(prev.botConfig)
    const clearIfRemoved = (id: string | null) => (id && removedIds.has(id) ? null : id)
    const nextDirectBotId = clearIfRemoved(config.directDispatch.targetBotId)
    return {
      ...prev,
      botConfig: {
        ...config,
        vocaloidPresetEnabled: false,
        hideVocaloidPresetBots: false,
        enabledExpansionBotIds: [],
        hiddenBotIds: config.hiddenBotIds.filter((id) => !removedIds.has(id)),
        roleBindings: {
          dispatcherBotId: clearIfRemoved(config.roleBindings.dispatcherBotId),
          intakeBotId: clearIfRemoved(config.roleBindings.intakeBotId),
          memoryBotId: clearIfRemoved(config.roleBindings.memoryBotId)
        },
        directDispatch: {
          ...config.directDispatch,
          mode: nextDirectBotId ? config.directDispatch.mode : 'board_auto',
          targetBotId: nextDirectBotId,
          targetBotName: nextDirectBotId ? config.directDispatch.targetBotName : null
        }
      }
    }
  })
  runtime?.notifyBotsChanged?.({ kinds: ['bot'] })
  return { state: nextState, removed, errors }
}
