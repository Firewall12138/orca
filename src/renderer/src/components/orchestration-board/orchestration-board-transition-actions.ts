import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { useAppStore } from '@/store/index'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/chat-pane-address'
import {
  absorbOrDiscardSubtask,
  mergeSubtasksWithArchive
} from '../../../../shared/orchestration-board/orchestration-slot-scheduler'
import {
  moveSubtaskAcrossBigTasks,
  promoteChainedChildAfterParent,
  promoteWaitingHeadIfSlotIdle,
  transitionSubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-transitions'
import { latestSessionIdentity } from '../../../../shared/orchestration-board/orchestration-session-ownership'
import type {
  RichAttachment,
  SubtaskStatus,
  TetoMergeCompressResult
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { completeSubtaskAction, type BoardActionContext } from './orchestration-board-actions'
import { scheduleSubtaskTetoDistill } from './orchestration-board-bigtask-actions'
import { dispatchPromptForRunningSubtask } from './orchestration-board-dispatch-actions'

function closeIndependentMergedSessionTab(input: {
  worktreeId: string | null
  sessionId: string | null
  tabId: string | null
}): boolean {
  if (!input.worktreeId || (!input.sessionId && !input.tabId)) {
    return false
  }
  const appState = useAppStore.getState()
  const tabs = appState.unifiedTabsByWorktree[input.worktreeId] ?? []
  const structuredTabId = input.sessionId ? structuredAgentSessionTabId(input.sessionId) : null
  const matched = tabs.find(
    (tab) =>
      (input.tabId && (tab.id === input.tabId || tab.entityId === input.tabId)) ||
      (structuredTabId && (tab.id === structuredTabId || tab.entityId === structuredTabId)) ||
      (input.sessionId && (tab.entityId === input.sessionId || tab.id.endsWith(input.sessionId)))
  )
  if (!matched) {
    return false
  }
  return dispatchWorkspaceTabCommand({
    type: 'close',
    target: { kind: 'tab', worktreeId: input.worktreeId, tabId: matched.id },
    retireSession: true
  })
}

export async function moveSubtaskStatusAction(
  ctx: BoardActionContext,
  subtaskId: string,
  status: SubtaskStatus,
  extraNote?: string,
  dispatchedRunIds?: Set<string>
): Promise<{ needsUrgentFallback: boolean }> {
  if (status === 'done') {
    await completeSubtaskAction(ctx, subtaskId, extraNote, dispatchedRunIds)
    return { needsUrgentFallback: false }
  }
  const res = transitionSubtaskStatus(ctx.getState(), subtaskId, status, Date.now(), extraNote)
  if (res.needsUrgentFallback) {
    return { needsUrgentFallback: true }
  }
  let finalState = res.state
  let promotedId: string | null = null
  if (status === 'reviewing') {
    const chained = promoteChainedChildAfterParent(finalState, subtaskId)
    finalState = chained.state
    promotedId = chained.promotedSubtaskId
  }
  await ctx.commit(finalState)
  if (res.needsDispatch) {
    await dispatchPromptForRunningSubtask(ctx, subtaskId, { extraNote, dispatchedRunIds })
  }
  if (promotedId) {
    await dispatchPromptForRunningSubtask(ctx, promotedId, { dispatchedRunIds })
  }
  return { needsUrgentFallback: false }
}

export async function moveSubtaskAcrossBigTaskAction(
  ctx: BoardActionContext,
  subtaskId: string,
  targetBigTaskId: string,
  status: SubtaskStatus,
  dispatchedRunIds?: Set<string>
): Promise<{ needsUrgentFallback: boolean }> {
  const res = moveSubtaskAcrossBigTasks(ctx.getState(), subtaskId, targetBigTaskId, status)
  await ctx.commit(res.state)
  if (res.needsDispatch) {
    await dispatchPromptForRunningSubtask(ctx, subtaskId, { dispatchedRunIds })
  }
  return { needsUrgentFallback: res.needsUrgentFallback }
}

export async function mergeSubtasksWithPromoteAction(
  ctx: BoardActionContext,
  input: {
    sourceId: string
    targetId: string
    reason?: string
    attachments?: RichAttachment[]
  },
  dispatchedRunIds?: Set<string>
): Promise<{
  closedSourceTab: boolean
  injectedIntoTarget: boolean
  compressMode?: TetoMergeCompressResult['mode']
}> {
  const before = ctx.getState()
  const source = before.subtasks.find((s) => s.id === input.sourceId)
  const target = before.subtasks.find((s) => s.id === input.targetId)
  if (!source || !target) {
    return { closedSourceTab: false, injectedIntoTarget: false }
  }
  const sourceIdentity = latestSessionIdentity(source, before.bigTasks)
  const targetIdentity = latestSessionIdentity(target, before.bigTasks)
  const sourceReq = before.requirements.find((r) => r.id === source.requirementId)

  // Snapshot the source session's latest real findings before closing its tab so merged knowledge is lossless.
  const sourceLastReply =
    sourceIdentity.sessionId && sourceIdentity.sessionId !== targetIdentity.sessionId
      ? await window.api.orchestrationBoard
          .readSessionLastReply(sourceIdentity.sessionId)
          .catch(() => null)
      : null

  const merged = mergeSubtasksWithArchive(before, input)
  const promoted = promoteWaitingHeadIfSlotIdle(merged, source.bigTaskId)
  await ctx.commit(promoted.state)
  scheduleSubtaskTetoDistill({
    kind: 'absorb_subtask',
    stateBefore: before,
    subtask: source,
    requirementId: target.requirementId,
    targetBigTaskId: target.bigTaskId,
    userNote: [
      `合并至 #${target.seq} ${target.title}`,
      input.reason?.trim() || '',
      sourceLastReply?.trim() ? `源会话结论：${sourceLastReply.trim().slice(0, 500)}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  })
  if (promoted.promotedSubtaskId) {
    await dispatchPromptForRunningSubtask(ctx, promoted.promotedSubtaskId, { dispatchedRunIds })
  }

  // Close #source's independent Orca chat tab/session so it vanishes from both board and sidebar.
  const sharesSession = Boolean(
    (sourceIdentity.sessionId && sourceIdentity.sessionId === targetIdentity.sessionId) ||
    (sourceIdentity.tabId && sourceIdentity.tabId === targetIdentity.tabId)
  )
  const closedSourceTab = sharesSession
    ? false
    : closeIndependentMergedSessionTab({
        worktreeId: sourceReq?.worktreeId ?? null,
        sessionId: sourceIdentity.sessionId,
        tabId: sourceIdentity.tabId
      })

  // Compress source context via Teto fast/low-cost model first so target coding sessions never
  // wake unnecessarily or ingest raw multi-turn notes and duplicate historical screenshots.
  let injectedIntoTarget = false
  let compressMode: TetoMergeCompressResult['mode'] | undefined
  const newUserAttachments = input.attachments ?? []
  if (targetIdentity.sessionId) {
    const compressed = await window.api.orchestrationBoard
      .tetoCompressMerge({
        requirementId: target.requirementId,
        targetBigTaskId: target.bigTaskId,
        sourceSeq: source.seq,
        sourceTitle: source.title,
        sourceNotes: source.notes,
        sourceLastReply,
        sourceAttachments: source.attachments.map((att) => ({
          name: att.name,
          kind: att.kind,
          path: att.path
        })),
        targetSeq: target.seq,
        targetTitle: target.title,
        targetNotes: target.notes,
        userReason: input.reason?.trim() ?? '',
        hasNewUserAttachments: newUserAttachments.length > 0,
        sharesSession
      })
      .catch(() => null)
    compressMode = compressed?.mode
    if (compressed?.shouldNotifyTargetSession && compressed.compactPrompt.trim()) {
      const sent = await window.api.orchestrationBoard
        .sendToSession({
          sessionId: targetIdentity.sessionId,
          prompt: compressed.compactPrompt,
          // Never re-send source's historical screenshots; only forward newly attached user files.
          attachments: newUserAttachments
        })
        .catch(() => ({ ok: false }))
      injectedIntoTarget = sent.ok
    }
  }
  return { closedSourceTab, injectedIntoTarget, compressMode }
}

export async function absorbOrDiscardWithPromoteAction(
  ctx: BoardActionContext,
  input: {
    subtaskId: string
    mode: 'absorb' | 'delete'
    targetBigTaskId?: string
    reason?: string
    attachments?: RichAttachment[]
  },
  dispatchedRunIds?: Set<string>
): Promise<void> {
  const before = ctx.getState()
  const sourceSubtask = before.subtasks.find((s) => s.id === input.subtaskId)
  const sourceBtId = sourceSubtask?.bigTaskId
  const after = absorbOrDiscardSubtask(before, input)
  const promoted = sourceBtId
    ? promoteWaitingHeadIfSlotIdle(after, sourceBtId)
    : { state: after, promotedSubtaskId: null }
  await ctx.commit(promoted.state)
  if (input.mode === 'absorb' && sourceSubtask) {
    const targetBtId = input.targetBigTaskId ?? sourceSubtask.bigTaskId
    const targetBt = promoted.state.bigTasks.find((bt) => bt.id === targetBtId)
    if (targetBt) {
      scheduleSubtaskTetoDistill({
        kind: 'absorb_subtask',
        stateBefore: before,
        subtask: sourceSubtask,
        requirementId: targetBt.requirementId,
        targetBigTaskId: targetBt.id,
        userNote: input.reason
      })
    }
  }
  if (promoted.promotedSubtaskId) {
    await dispatchPromptForRunningSubtask(ctx, promoted.promotedSubtaskId, { dispatchedRunIds })
  }
}
