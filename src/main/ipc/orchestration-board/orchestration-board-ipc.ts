import { ipcMain } from 'electron'
import type { LarkRegion } from '../../../shared/connector-bot-lark-contract'
import type {
  FeishuMessageOrigin,
  MemoryEmbeddingProfile,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem
} from '../../../shared/orchestration-board/orchestration-board-types'
import {
  pickOrchestrationAttachments,
  readOrchestrationClipboard
} from '../../orchestration-board/orchestration-board-attachments'
import {
  focusMainOrcaAndOpenBoard,
  hideOutsideCaptureWindow,
  installOutsideCaptureFocusWatchers,
  moveOutsideCaptureY,
  revealOutsideCaptureNow,
  setOutsideCaptureExpanded,
  syncOutsideCaptureWindowVisibility
} from '../../orchestration-board/orchestration-board-capture-window'
import { orchestrationFeishuBridge } from '../../orchestration-board/orchestration-board-feishu'
import {
  deriveConciseRequirementSeed,
  inspectGitWorktree,
  suggestRequirementForStagingCard,
  writeBasicMemoryCrossAgentHandoff
} from '../../orchestration-board/orchestration-board-handoff'
import {
  applyMemoryBackendProfile,
  getMemoryBackendJobStatus,
  getMemoryBackendStatus,
  runMemoryAutoDream
} from '../../orchestration-board/orchestration-board-memory'
import {
  runExternalWaitProbe,
  wakeExternalWaitManually
} from '../../orchestration-board/orchestration-board-probes'
import { orchestrationBoardStore } from '../../orchestration-board/orchestration-board-store'
import { provisionVocaloidBots } from '../../orchestration-board/orchestration-board-vocaloid-bots'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'

export function registerOrchestrationBoardHandlers(runtime?: OrcaRuntimeService): void {
  installOutsideCaptureFocusWatchers()
  void orchestrationFeishuBridge.startIfEnabled().catch(() => undefined)
  if (!isBackgroundLaunch()) {
    setTimeout(() => {
      void provisionVocaloidBots(runtime?.bots).catch(() => undefined)
    }, 2500)
  }

  ipcMain.handle('orchestrationBoard:getState', () => orchestrationBoardStore.getState())
  ipcMain.handle('orchestrationBoard:replaceState', (_event, next: OrchestrationBoardState) =>
    orchestrationBoardStore.replaceState(next)
  )
  ipcMain.handle('orchestrationBoard:refreshCatalog', () =>
    orchestrationBoardStore.refreshAgentCatalog()
  )
  ipcMain.handle(
    'orchestrationBoard:saveAttachment',
    (_event, input: { name: string; mimeType: string; dataUrl: string; kind: 'image' | 'file' }) =>
      orchestrationBoardStore.saveAttachmentDataUrl(input)
  )
  ipcMain.handle('orchestrationBoard:pickAttachments', (event) =>
    pickOrchestrationAttachments(event.sender)
  )
  ipcMain.handle(
    'orchestrationBoard:readClipboard',
    (event, options?: { plainTextOnly?: boolean }) =>
      readOrchestrationClipboard(event.sender, options)
  )
  ipcMain.handle('orchestrationBoard:inspectWorktree', (_event, worktreePath: string) =>
    inspectGitWorktree(worktreePath)
  )
  ipcMain.handle('orchestrationBoard:deriveRequirementSeed', (_event, rawContext: string) =>
    deriveConciseRequirementSeed(rawContext)
  )
  ipcMain.handle(
    'orchestrationBoard:suggestStaging',
    async (_event, input: { title: string; body: string }) => {
      const state = await orchestrationBoardStore.getState()
      return suggestRequirementForStagingCard(input, state.requirements)
    }
  )
  ipcMain.handle(
    'orchestrationBoard:writeHandoff',
    async (
      _event,
      input: {
        requirement: RequirementItem
        subtask: SubtaskItem
        fromAgent: string
        toAgent: string
        toModel: string
        toEffort: string
        userNote?: string
      }
    ) => {
      const state = await orchestrationBoardStore.getState()
      return writeBasicMemoryCrossAgentHandoff({
        ...input,
        basicMemoryRoot: state.memory.basicMemoryRoot
      })
    }
  )
  ipcMain.handle('orchestrationBoard:runProbe', (_event, waitId: string) =>
    runExternalWaitProbe(waitId)
  )
  ipcMain.handle('orchestrationBoard:wakeWait', (_event, waitId: string) =>
    wakeExternalWaitManually(waitId)
  )
  ipcMain.handle(
    'orchestrationBoard:feishuStartQr',
    (_event, input: { region: LarkRegion; botName: string }) =>
      orchestrationFeishuBridge.startQrRegistration(input.region, input.botName)
  )
  ipcMain.handle('orchestrationBoard:feishuPollQr', (_event, sessionId: string) =>
    orchestrationFeishuBridge.pollQrRegistration(sessionId)
  )
  ipcMain.handle(
    'orchestrationBoard:feishuSaveConfig',
    (
      _event,
      input: {
        enabled: boolean
        region: LarkRegion
        appId: string
        appSecret?: string
        defaultRoute: 'staging' | 'miku'
        allowedChatIds: string[]
        allowedSenderOpenIds: string[]
      }
    ) => orchestrationFeishuBridge.saveConfig(input)
  )
  ipcMain.handle(
    'orchestrationBoard:feishuReply',
    (_event, input: { origin: FeishuMessageOrigin; text: string }) =>
      orchestrationFeishuBridge.replyToOrigin(input.origin, input.text)
  )
  ipcMain.handle('orchestrationBoard:setOutsideCapture', async (_event, enabled: boolean) => {
    const next = await orchestrationBoardStore.mutate((prev) => ({
      ...prev,
      outsideCaptureEnabled: enabled
    }))
    if (!enabled) {
      hideOutsideCaptureWindow()
    } else {
      await syncOutsideCaptureWindowVisibility(true)
    }
    return next
  })
  ipcMain.handle('orchestrationBoard:setCaptureExpanded', (_event, expanded: boolean) => {
    setOutsideCaptureExpanded(expanded)
  })
  ipcMain.handle('orchestrationBoard:moveCaptureY', (_event, deltaY: number) => {
    moveOutsideCaptureY(deltaY)
  })
  ipcMain.handle('orchestrationBoard:revealOutsideCapture', (_event, expanded = false) =>
    revealOutsideCaptureNow(expanded)
  )
  ipcMain.handle('orchestrationBoard:openMainBoard', () => {
    focusMainOrcaAndOpenBoard()
  })
  ipcMain.handle('orchestrationBoard:provisionVocaloidBots', (_event, overwriteSouls = false) =>
    provisionVocaloidBots(runtime?.bots, { overwriteSouls })
  )
  ipcMain.handle('orchestrationBoard:getMemoryStatus', () => getMemoryBackendStatus())
  ipcMain.handle('orchestrationBoard:getMemoryJobStatus', () => getMemoryBackendJobStatus())
  ipcMain.handle(
    'orchestrationBoard:applyMemoryProfile',
    (
      _event,
      input: {
        embeddingProfile: MemoryEmbeddingProfile
        httpEndpoint: string
        rerankerEnabled: boolean
        reindex: boolean
      }
    ) => applyMemoryBackendProfile(input)
  )
  ipcMain.handle('orchestrationBoard:runAutoDream', (_event, force: boolean) =>
    runMemoryAutoDream(force)
  )
}
