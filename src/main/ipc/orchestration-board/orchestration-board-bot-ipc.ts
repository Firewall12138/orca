import { ipcMain } from 'electron'
import type { BotCapabilityRole } from '../../../shared/orchestration-board/orchestration-board-types'
import { normalizeOrchestrationBotConfig } from '../../../shared/orchestration-board/orchestration-bot-config'
import { updateBotCapabilities } from '../../orchestration-board/orchestration-board-bot-capabilities'
import {
  scheduleTaskLabelRefinement,
  type TaskLabelRefineRequest
} from '../../orchestration-board/orchestration-board-label-refiner'
import {
  removeVocaloidPresetBots,
  setVocaloidExpansionBots,
  setVocaloidPresetEnabled,
  setVocaloidPresetHidden,
  syncVocaloidBotsVisibilityAndPausedState
} from '../../orchestration-board/orchestration-board-bot-presets'
import {
  dispatchPromptDirectlyToBot,
  listAvailableBotsWithCapabilities,
  type DispatchToBotInput
} from '../../orchestration-board/orchestration-board-bot-resolver'
import { orchestrationBoardStore } from '../../orchestration-board/orchestration-board-store'
import { provisionVocaloidBots } from '../../orchestration-board/orchestration-board-vocaloid-bots'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'

export function registerOrchestrationBoardBotHandlers(runtime?: OrcaRuntimeService): void {
  // Eagerly warm board state so `bots.list` RPC filters hidden bots for Desktop & Mobile immediately.
  void orchestrationBoardStore.getState().catch(() => undefined)
  if (!isBackgroundLaunch()) {
    setTimeout(() => {
      void orchestrationBoardStore
        .getState()
        .then(async (state) => {
          const config = normalizeOrchestrationBotConfig(state.botConfig)
          if (config.vocaloidPresetEnabled && !config.hideVocaloidPresetBots) {
            await provisionVocaloidBots(runtime?.bots)
          }
          await syncVocaloidBotsVisibilityAndPausedState(runtime, config)
        })
        .catch(() => undefined)
    }, 2500)
  }

  ipcMain.handle('orchestrationBoard:listBots', () => listAvailableBotsWithCapabilities(runtime))
  ipcMain.handle('orchestrationBoard:dispatchToBot', (_event, input: DispatchToBotInput) =>
    dispatchPromptDirectlyToBot(runtime, input)
  )
  ipcMain.handle('orchestrationBoard:setVocaloidPresetEnabled', (_event, enabled: boolean) =>
    setVocaloidPresetEnabled(runtime, enabled)
  )
  ipcMain.handle('orchestrationBoard:setVocaloidPresetHidden', (_event, hidden: boolean) =>
    setVocaloidPresetHidden(runtime, hidden)
  )
  ipcMain.handle(
    'orchestrationBoard:setVocaloidExpansionBots',
    (_event, enabledExpansionBotIds: string[]) =>
      setVocaloidExpansionBots(runtime, enabledExpansionBotIds)
  )
  ipcMain.handle('orchestrationBoard:removeVocaloidPresetBots', (_event, deleteFolder = false) =>
    removeVocaloidPresetBots(runtime, deleteFolder)
  )
  ipcMain.handle(
    'orchestrationBoard:setBotCapabilities',
    (_event, input: { botId: string; capabilities: BotCapabilityRole[] }) =>
      updateBotCapabilities(runtime?.bots, input.botId, input.capabilities)
  )
  ipcMain.handle('orchestrationBoard:provisionVocaloidBots', (_event, overwriteSouls = false) =>
    provisionVocaloidBots(runtime?.bots, { overwriteSouls })
  )
  ipcMain.handle('orchestrationBoard:refineTaskLabels', (_event, input: TaskLabelRefineRequest) =>
    scheduleTaskLabelRefinement(input, runtime)
  )
}
