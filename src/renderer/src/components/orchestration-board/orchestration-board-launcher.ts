import { toast } from 'sonner'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import { findStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { useAppStore } from '@/store/index'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { settleAgentTabLaunch } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-host-agents'
import { structuredLaunchSlotTabId } from '@/lib/agent-session/launch/structured-agent-session-launch-slot'
import type { DashboardSnapshot } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  BigTaskItem,
  EngineSelection,
  OrchestrationBoardState,
  RequirementItem,
  SessionSlot,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { matchLiveCardForSession } from '../../../../shared/orchestration-board/orchestration-session-projection'
import { assembleSubtaskLaunchPrompt } from './orchestration-board-events'
export {
  findUnlinkedDashboardCards,
  syncWorkspacesIntoRequirements
} from './orchestration-board-workspace-sync'

export type LaunchedSessionBinding = {
  tabId: string | null
  sessionId: string | null
}

export type DeliveredSlotPromptResult = LaunchedSessionBinding & {
  mode: 'reused' | 'cold' | 'cold_fallback' | 'failed'
}

export async function launchNativeSubtaskSession(input: {
  state: OrchestrationBoardState
  requirement: RequirementItem | null
  bigTask: BigTaskItem
  subtask: SubtaskItem
  engine: EngineSelection
  handoffAnchor?: string
  extraNote?: string
}): Promise<LaunchedSessionBinding> {
  const worktreeId = input.requirement?.worktreeId
  if (!worktreeId) {
    return { tabId: null, sessionId: null }
  }
  const prompt = assembleSubtaskLaunchPrompt(input)
  const sessionOptions: Record<string, string> = {
    ...(input.engine.model ? { model: input.engine.model } : {}),
    ...(input.engine.effort ? { effort: input.engine.effort } : {}),
    ...(input.engine.contextSize ? { contextSize: input.engine.contextSize } : {})
  }
  const outcome = launchAgentInNewTabWithOutcome(
    {
      requestId: `orch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      agent: input.engine.agent,
      worktreeId,
      requestedSurface: 'chat',
      sessionOptions,
      chatSessionOptions: sessionOptions,
      prompt,
      promptDelivery: 'auto-submit',
      activate: false
    },
    false
  )
  if (!outcome || 'refused' in outcome) {
    return { tabId: null, sessionId: null }
  }
  const surfaceTabId =
    outcome.surface.kind === 'local-chat' || outcome.surface.kind === 'local-terminal'
      ? outcome.surface.tabId
      : undefined
  const settled = await settleAgentTabLaunch(outcome).catch(() => null)
  if (!settled || (settled.kind !== 'structured' && settled.kind !== 'terminal')) {
    return { tabId: null, sessionId: null }
  }
  const receipt =
    settled.kind === 'structured'
      ? (settled.promptDeliveryResult ?? outcome.promptDeliveryResult)
      : outcome.promptDeliveryResult
  if (receipt && !(await receipt.catch(() => null))?.delivered) {
    return { tabId: null, sessionId: null }
  }
  const sessionId = settled.kind === 'structured' ? settled.sessionId : null
  const tabId = sessionId
    ? structuredLaunchSlotTabId(sessionId, surfaceTabId)
    : (surfaceTabId ?? null)
  return { tabId, sessionId }
}

/** Deliver a subtask prompt into the subtask's own existing session if any, otherwise launch a dedicated fresh native tab. */
export async function deliverSubtaskPromptToSlot(input: {
  state: OrchestrationBoardState
  requirement: RequirementItem | null
  bigTask: BigTaskItem
  subtask: SubtaskItem
  slot: SessionSlot | null
  engine: EngineSelection
  handoffAnchor?: string
  extraNote?: string
}): Promise<DeliveredSlotPromptResult> {
  const worktreeId = input.requirement?.worktreeId
  if (!worktreeId) {
    return { tabId: null, sessionId: null, mode: 'failed' }
  }
  const activeRun =
    input.subtask.runs.find((r) => r.id === input.subtask.activeRunId) ??
    input.subtask.runs.at(-1) ??
    null
  const existingSessionId = activeRun?.sessionId ?? null
  if (existingSessionId) {
    const prompt = assembleSubtaskLaunchPrompt({ ...input, continuingSession: true })
    const sent = await window.api.orchestrationBoard
      .sendToSession({
        sessionId: existingSessionId,
        prompt,
        attachments: activeRun?.instruction?.attachments ?? input.subtask.attachments
      })
      .catch((error: unknown) => ({
        ok: false,
        sessionClosed: false,
        sessionId: existingSessionId,
        error: error instanceof Error ? error.message : String(error)
      }))
    if (sent.ok) {
      const resolvedTabId =
        activeRun?.tabId && !activeRun.tabId.startsWith('agent-session:')
          ? activeRun.tabId
          : structuredLaunchSlotTabId(existingSessionId)
      return { tabId: resolvedTabId, sessionId: existingSessionId, mode: 'reused' }
    }
    if (activeRun?.instruction && !sent.sessionClosed) {
      return { tabId: null, sessionId: null, mode: 'failed' }
    }
    const fallback = await launchNativeSubtaskSession(input)
    return {
      ...fallback,
      mode: fallback.sessionId || fallback.tabId ? 'cold_fallback' : 'failed'
    }
  }
  const launched = await launchNativeSubtaskSession(input)
  return { ...launched, mode: launched.sessionId || launched.tabId ? 'cold' : 'failed' }
}

export function focusNativeSubtaskSession(input: {
  worktreeId: string | null
  tabId: string | null
  sessionId: string | null
  snapshot: DashboardSnapshot
  onAfterReveal?: () => void
}): boolean {
  const matchedCard = matchLiveCardForSession(input.snapshot.cards, {
    sessionId: input.sessionId,
    tabId: input.tabId,
    worktreeId: input.worktreeId
  })

  const targetWorktreeId = matchedCard?.worktreeId ?? input.worktreeId
  const exactTab =
    input.sessionId && targetWorktreeId
      ? findStructuredAgentSessionTab(useAppStore.getState().unifiedTabsByWorktree, {
          workspaceId: targetWorktreeId,
          sessionId: input.sessionId
        })
      : null
  const targetTabId = exactTab?.id ?? matchedCard?.tabId ?? (input.sessionId ? null : input.tabId)
  if (
    !targetWorktreeId ||
    !targetTabId ||
    (!matchedCard && !exactTab && input.snapshot.cards.some((card) => card.tabId === targetTabId))
  ) {
    toast.info('没有找到本任务对应的会话，请查看执行记录')
    return false
  }
  const revealed = revealDashboardAgent({
    repoId: matchedCard?.repoId ?? '',
    worktreeId: targetWorktreeId,
    tabId: targetTabId,
    leafId: matchedCard?.leafId ?? null,
    executionHostId: matchedCard?.executionHostId ?? undefined
  })
  if (revealed) {
    input.onAfterReveal?.()
  } else {
    toast.info('原会话不可用，请查看执行记录')
  }
  return revealed
}
