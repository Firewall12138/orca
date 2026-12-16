import { describe, expect, it } from 'vitest'
import { chatPaneKey, structuredAgentSessionTabId } from '../agent-session/view/chat-pane-address'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import { collectSubtaskChainStacks } from './orchestration-subtask-chain'
import {
  reconcileSubtasksWithLiveSessions,
  type LiveSessionProjectionCard
} from './orchestration-session-projection'
import type { OrchestrationBoardState, SubtaskItem } from './orchestration-board-types'

function makeSharedBoard(sessionId: string, tabId: string): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-1',
    requirements: [
      {
        id: 'req-1',
        name: 'Orca-自进化',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/wt-1',
        repoName: 'Orca-自进化',
        branch: 'main',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-1',
        requirementId: 'req-1',
        title: '编排看板与桌面浮窗自进化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-1',
            label: '主槽',
            kind: 'persistent',
            busySubtaskId: 'st-40',
            sessionId,
            tabId,
            engine: DEFAULT_ENGINE,
            lastUsedAt: 3000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 3000
      }
    ]
  }
}

function makeSub(
  id: string,
  seq: number,
  status: 'running' | 'awaiting_reply',
  slotId: string | null,
  sessionId: string,
  tabId: string,
  startedAt: number
): SubtaskItem {
  return {
    id,
    seq,
    requirementId: 'req-1',
    bigTaskId: 'bt-1',
    title: `任务 #${seq}`,
    status,
    engine: DEFAULT_ENGINE,
    slotId,
    queueOrder: 0,
    runs: [
      {
        id: `run-${seq}`,
        engine: DEFAULT_ENGINE,
        triggerKind: 'reopen',
        sessionId,
        tabId,
        startedAt,
        endedAt: status === 'running' ? null : startedAt + 50,
        summary: '复用热槽位'
      }
    ],
    activeRunId: `run-${seq}`,
    externalWaitId: null,
    diffStat: null,
    question: status === 'awaiting_reply' ? { kind: 'clarify', prompt: '待确认' } : null,
    replyDraft: null,
    feishuOrigin: null,
    attachments: [],
    notes: '',
    createdAt: startedAt,
    updatedAt: startedAt
  }
}

describe('single authoritative session owner resolution (prevents #29/#40/#41 triple running)', () => {
  const sharedSid = 'sess-shared-816f'
  const sharedTab = structuredAgentSessionTabId(sharedSid)
  const workingCard: LiveSessionProjectionCard = {
    paneKey: chatPaneKey(sharedSid),
    tabId: sharedTab,
    worktreeId: 'wt-1',
    dotState: 'working',
    bucket: 'active',
    finishedAt: null
  }

  it('never cross-activates awaiting_reply siblings when another task runs on the same hot-slot session', () => {
    const state: OrchestrationBoardState = {
      ...makeSharedBoard(sharedSid, sharedTab),
      subtasks: [
        makeSub('st-29', 29, 'awaiting_reply', null, sharedSid, sharedTab, 1000),
        makeSub('st-40', 40, 'running', 'slot-1', sharedSid, sharedTab, 3000),
        makeSub('st-41', 41, 'awaiting_reply', null, sharedSid, sharedTab, 2000)
      ]
    }
    const projected = reconcileSubtasksWithLiveSessions(state, [workingCard], new Set(), 3100)
    expect(projected.state.subtasks.find((s) => s.id === 'st-40')?.status).toBe('running')
    expect(projected.state.subtasks.find((s) => s.id === 'st-29')?.status).toBe('awaiting_reply')
    expect(projected.state.subtasks.find((s) => s.id === 'st-41')?.status).toBe('awaiting_reply')
    expect(projected.state.bigTasks[0]!.slots).toHaveLength(1)
  })

  it('self-heals corrupted duplicate running siblings on the same sessionId and strips bogus temp slots', () => {
    const base = makeSharedBoard(sharedSid, sharedTab)
    const corrupted: OrchestrationBoardState = {
      ...base,
      bigTasks: base.bigTasks.map((bt) => ({
        ...bt,
        slots: [
          bt.slots[0]!,
          {
            id: 'slot-tmp-29',
            label: '续聊 #1',
            kind: 'temporary',
            busySubtaskId: 'st-29',
            sessionId: sharedSid,
            tabId: sharedTab,
            engine: DEFAULT_ENGINE,
            lastUsedAt: 3000
          }
        ]
      })),
      subtasks: [
        makeSub('st-29', 29, 'running', 'slot-tmp-29', sharedSid, sharedTab, 3010),
        makeSub('st-40', 40, 'running', 'slot-1', sharedSid, sharedTab, 3000),
        makeSub('st-41', 41, 'running', null, sharedSid, sharedTab, 3010)
      ]
    }
    const healed = reconcileSubtasksWithLiveSessions(corrupted, [workingCard], new Set(), 3200)
    expect(healed.state.subtasks.find((s) => s.id === 'st-40')?.status).toBe('running')
    expect(healed.state.subtasks.find((s) => s.id === 'st-29')?.status).toBe('reviewing')
    expect(healed.state.subtasks.find((s) => s.id === 'st-41')?.status).toBe('reviewing')
    expect(healed.state.bigTasks[0]!.slots).toHaveLength(1)
  })

  it('stacks a waiting hot-slot task underneath its running session owner even when another parallel task is running', () => {
    const base = makeSharedBoard(sharedSid, sharedTab)
    const urgentSid = 'sess-urgent-38'
    const urgentTab = structuredAgentSessionTabId(urgentSid)
    const subtasks: SubtaskItem[] = [
      makeSub('st-40', 40, 'running', 'slot-1', sharedSid, sharedTab, 3000),
      makeSub('st-38', 38, 'running', 'slot-tmp-38', urgentSid, urgentTab, 3050),
      {
        ...makeSub('st-29', 29, 'awaiting_reply', null, sharedSid, sharedTab, 2000),
        status: 'waiting',
        question: null,
        queueOrder: 1
      }
    ]
    const stacks = collectSubtaskChainStacks(subtasks, base.bigTasks)
    const stack40 = stacks.find((s) => s.head.id === 'st-40')
    expect(stack40?.queued.map((s) => s.id)).toEqual(['st-29'])
    expect(stacks.some((s) => s.head.id === 'st-29')).toBe(false)
  })
})
