import { useMemo, useSyncExternalStore } from 'react'
import {
  DEFAULT_ORCHESTRATION_BOT_CONFIG,
  isBotHiddenByBoardConfig,
  normalizeOrchestrationBotConfig
} from '../../../../shared/orchestration-board/orchestration-bot-config'
import type { OrchestrationBotConfig } from '../../../../shared/orchestration-board/orchestration-board-types'

export type BoardHiddenBotsSnapshot = {
  vocaloidPresetEnabled: boolean
  hideVocaloidPresetBots: boolean
  enabledExpansionBotIds: ReadonlySet<string>
  hiddenBotIds: ReadonlySet<string>
  config: OrchestrationBotConfig
}

let snapshot: BoardHiddenBotsSnapshot = {
  vocaloidPresetEnabled: DEFAULT_ORCHESTRATION_BOT_CONFIG.vocaloidPresetEnabled,
  hideVocaloidPresetBots: DEFAULT_ORCHESTRATION_BOT_CONFIG.hideVocaloidPresetBots,
  enabledExpansionBotIds: new Set(),
  hiddenBotIds: new Set(),
  config: DEFAULT_ORCHESTRATION_BOT_CONFIG
}
let attachedToMain = false
const listeners = new Set<() => void>()

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((item) => right.has(item))
}

export function publishBoardHiddenBots(rawConfig?: Partial<OrchestrationBotConfig> | null): void {
  const config = normalizeOrchestrationBotConfig(rawConfig)
  const nextIds = new Set(config.hiddenBotIds)
  const nextExpIds = new Set(config.enabledExpansionBotIds)
  if (
    snapshot.vocaloidPresetEnabled === config.vocaloidPresetEnabled &&
    snapshot.hideVocaloidPresetBots === config.hideVocaloidPresetBots &&
    sameSet(snapshot.enabledExpansionBotIds, nextExpIds) &&
    sameSet(snapshot.hiddenBotIds, nextIds)
  ) {
    return
  }
  snapshot = {
    vocaloidPresetEnabled: config.vocaloidPresetEnabled,
    hideVocaloidPresetBots: config.hideVocaloidPresetBots,
    enabledExpansionBotIds: nextExpIds,
    hiddenBotIds: nextIds,
    config
  }
  for (const listener of listeners) {
    listener()
  }
}

function attachBoardHiddenBotsToMain(): void {
  if (attachedToMain || typeof window === 'undefined') {
    return
  }
  const api = window.api?.orchestrationBoard
  if (!api) {
    return
  }
  attachedToMain = true
  api.onStateChanged?.((state) => {
    publishBoardHiddenBots(state.botConfig)
  })
  void api
    .getState?.()
    .then((state) => publishBoardHiddenBots(state.botConfig))
    .catch(() => undefined)
}

export function subscribeBoardHiddenBots(listener: () => void): () => void {
  attachBoardHiddenBotsToMain()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readBoardHiddenBots(): BoardHiddenBotsSnapshot {
  return snapshot
}

export function withoutBoardHiddenBots<B extends { id: string; name: string }>(
  bots: readonly B[],
  hidden: BoardHiddenBotsSnapshot
): readonly B[] {
  const kept = bots.filter((bot) => !isBotHiddenByBoardConfig(bot, hidden.config))
  return kept.length === bots.length ? bots : kept
}

/** Subscribes to orchestration-board bot visibility settings and filters hidden preset/expansion bots. */
export function useBoardVisibleBots<B extends { id: string; name: string }>(
  allBots: readonly B[]
): readonly B[] {
  const hidden = useSyncExternalStore(
    subscribeBoardHiddenBots,
    readBoardHiddenBots,
    readBoardHiddenBots
  )
  return useMemo(() => withoutBoardHiddenBots(allBots, hidden), [allBots, hidden])
}
