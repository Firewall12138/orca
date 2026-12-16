import { ipcMain } from 'electron'
import type { LarkRegion } from '../../../shared/connector-bot-lark-contract'
import type {
  FeishuMessageOrigin,
  MemoryEmbeddingProfile,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  SubtaskItem,
  TetoDistillRequest,
  TetoMergeCompressRequest
} from '../../../shared/orchestration-board/orchestration-board-types'
import { registerOrchestrationBoardBotHandlers } from './orchestration-board-bot-ipc'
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
  assembleRequirementSeedWithGumi,
  assembleSubtaskForBigTaskWithGumi
} from '../../orchestration-board/orchestration-board-gumi'
import { installGumiFeedbackWatcher } from '../../orchestration-board/orchestration-board-gumi-feedback'
import {
  inspectGitWorktree,
  writeBasicMemoryCrossAgentHandoff
} from '../../orchestration-board/orchestration-board-handoff'
import {
  applyMemoryBackendProfile,
  getMemoryBackendJobStatus,
  getMemoryBackendStatus,
  runMemoryAutoDream
} from '../../orchestration-board/orchestration-board-memory'
import {
  dispatchToMiku,
  type DispatchToMikuInput
} from '../../orchestration-board/orchestration-board-miku'
import {
  installMergeAdvisorPatrol,
  runMergeAdvisorScan
} from '../../orchestration-board/orchestration-board-merge-advisor'
import { installMikuRouteWatcher } from '../../orchestration-board/orchestration-board-miku-routes'
import {
  readStructuredSessionLastReply,
  sendPromptToStructuredSession
} from '../../orchestration-board/orchestration-board-session-delivery'
import {
  installExternalWaitPatrol,
  runExternalWaitProbe,
  wakeExternalWaitManually
} from '../../orchestration-board/orchestration-board-probes'
import {
  classifyStagingCardRequirement,
  installStagingAutoClassifier
} from '../../orchestration-board/orchestration-board-staging-classifier'
import { orchestrationBoardStore } from '../../orchestration-board/orchestration-board-store'
import {
  compressSubtaskMergeWithTeto,
  scheduleTetoMemoryDistill
} from '../../orchestration-board/orchestration-board-teto'
import {
  archiveOrDeleteRequirement,
  inspectRequirementLifecycle,
  mergeRequirementsWorkspace,
  reopenArchivedRequirement,
  type RequirementTeardownMode
} from '../../orchestration-board/orchestration-board-worktree-lifecycle'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

export function registerOrchestrationBoardHandlers(runtime?: OrcaRuntimeService): void {
  installOutsideCaptureFocusWatchers()
  installStagingAutoClassifier(runtime)
  installGumiFeedbackWatcher(orchestrationBoardStore, runtime)
  installMergeAdvisorPatrol()
  installMikuRouteWatcher(runtime, {
    replyToFeishu: (origin, text) => orchestrationFeishuBridge.replyToOrigin(origin, text)
  })
  installExternalWaitPatrol(runtime)
  orchestrationFeishuBridge.setRuntime(runtime)
  void orchestrationFeishuBridge.startIfEnabled().catch(() => undefined)
  registerOrchestrationBoardBotHandlers(runtime)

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
  ipcMain.handle('orchestrationBoard:deriveRequirementSeed', async (_event, rawContext: string) => {
    const state = await orchestrationBoardStore.getState()
    return assembleRequirementSeedWithGumi(state, rawContext, { runtime })
  })
  ipcMain.handle(
    'orchestrationBoard:assembleSubtask',
    async (_event, input: { bigTaskId: string; rawTitle: string; rawNotes: string }) => {
      const state = await orchestrationBoardStore.getState()
      return assembleSubtaskForBigTaskWithGumi(state, input, { runtime })
    }
  )
  ipcMain.handle('orchestrationBoard:tetoDistill', (_event, input: TetoDistillRequest) =>
    scheduleTetoMemoryDistill(runtime, input)
  )
  ipcMain.handle(
    'orchestrationBoard:tetoCompressMerge',
    (_event, input: TetoMergeCompressRequest) => compressSubtaskMergeWithTeto(runtime, input)
  )
  ipcMain.handle(
    'orchestrationBoard:suggestStaging',
    async (_event, input: { title: string; body: string }) => {
      const state = await orchestrationBoardStore.getState()
      return classifyStagingCardRequirement(state, input, { runtime })
    }
  )
  ipcMain.handle('orchestrationBoard:dispatchToMiku', (_event, input: DispatchToMikuInput) =>
    dispatchToMiku(runtime, input)
  )
  ipcMain.handle(
    'orchestrationBoard:sendToSession',
    (
      _event,
      input: {
        sessionId: string
        prompt: string
        attachments?: RichAttachment[]
      }
    ) => sendPromptToStructuredSession(runtime, input)
  )
  ipcMain.handle('orchestrationBoard:readSessionLastReply', (_event, sessionId: string) =>
    readStructuredSessionLastReply(runtime, sessionId)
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
    runExternalWaitProbe(waitId, runtime)
  )
  ipcMain.handle('orchestrationBoard:wakeWait', (_event, waitId: string) =>
    wakeExternalWaitManually(waitId, runtime)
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
  ipcMain.handle(
    'orchestrationBoard:inspectRequirementLifecycle',
    (_event, requirementId: string) => inspectRequirementLifecycle(requirementId)
  )
  ipcMain.handle(
    'orchestrationBoard:archiveOrDeleteRequirement',
    (
      _event,
      input: {
        requirementId: string
        mode: RequirementTeardownMode
        summary?: string
        closeMemory?: boolean
        deleteLocalBranch?: boolean
        force?: boolean
      }
    ) => archiveOrDeleteRequirement(input)
  )
  ipcMain.handle('orchestrationBoard:reopenArchivedRequirement', (_event, archiveId: string) =>
    reopenArchivedRequirement(archiveId)
  )
  ipcMain.handle(
    'orchestrationBoard:mergeRequirementsWorkspace',
    (
      _event,
      input: {
        sourceRequirementId: string
        targetRequirementId: string
        teardownSource?: boolean
      }
    ) => mergeRequirementsWorkspace(input)
  )
  ipcMain.handle('orchestrationBoard:runMergeAdvisorScan', (_event, force = false) =>
    runMergeAdvisorScan({ force: Boolean(force) })
  )
}
