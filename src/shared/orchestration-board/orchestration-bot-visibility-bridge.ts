import {
  isBotHiddenByBoardConfig,
  normalizeOrchestrationBotConfig,
  type OrchestrationBotConfig
} from './orchestration-bot-config'

let currentBotConfig: OrchestrationBotConfig | null = null

/** Plain-Node safe bridge populated by Electron main's orchestrationBoardStore so RPC `bots.list` stays Electron-free. */
export function publishMainBoardBotConfig(
  rawConfig?: Partial<OrchestrationBotConfig> | null
): void {
  currentBotConfig = rawConfig ? normalizeOrchestrationBotConfig(rawConfig) : null
}

export function readMainBoardBotConfig(): OrchestrationBotConfig | null {
  return currentBotConfig
}

export function filterVisibleBoardBots<B extends { id: string; name: string }>(
  bots: readonly B[]
): B[] {
  if (!currentBotConfig) {
    return [...bots]
  }
  return bots.filter((bot) => !isBotHiddenByBoardConfig(bot, currentBotConfig))
}
