import { describe, expect, it } from 'vitest'
import { chatPaneKey, structuredAgentSessionTabId } from '../agent-session/view/chat-pane-address'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import {
  appendTurnToSubtask,
  splitAppendedTurnToNewSubtask
} from './orchestration-routing-mutations'
import { ensureBoardRoutingProfiles } from './orchestration-routing-profile'
import {
  detectExplicitSubtaskRef,
  hasMultiRequirementConflictOrMikuAsk,
  recallTopRoutingCandidates
} from './orchestration-routing-recall'
import { reconcileSubtasksWithLiveSessions } from './orchestration-session-projection'
import { enqueueSubtaskInBigTask } from './orchestration-slot-scheduler'
import type { OrchestrationBoardState } from './orchestration-board-types'

function makeBoard(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    nextSeq: 41,
    activeRequirementId: 'req-orca',
    requirements: [
      {
        id: 'req-orca',
        name: 'Orca-自进化',
        worktreeId: 'wt-orca',
        worktreePath: '/tmp/orca',
        repoName: 'Orca-自进化',
        branch: 'Orca-自进化',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      },
      {
        id: 'req-pt',
        name: 'place-tab',
        worktreeId: 'wt-pt',
        worktreePath: '/tmp/place-tab',
        repoName: 'local_review_sdd',
        branch: 'place-tab',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-evo',
        requirementId: 'req-orca',
        title: '编排看板与桌面浮窗自进化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-evo',
            label: '看板主槽',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: 'sess-evo',
            tabId: structuredAgentSessionTabId('sess-evo'),
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ],
    subtasks: [
      {
        id: 'st-29',
        seq: 29,
        requirementId: 'req-orca',
        bigTaskId: 'bt-evo',
        title: '打通会话运行态自动投影与热槽位完成回收/FIFO排队拉起',
        status: 'reviewing',
        engine: DEFAULT_ENGINE,
        slotId: null,
        queueOrder: 0,
        runs: [],
        activeRunId: null,
        externalWaitId: null,
        diffStat: null,
        question: null,
        replyDraft: null,
        feishuOrigin: null,
        attachments: [],
        notes: '处理幽灵进行中任务状态自愈',
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'st-40',
        seq: 40,
        requirementId: 'req-orca',
        bigTaskId: 'bt-evo',
        title: '优化编排看板卡片 UI 截断与二级详情页',
        status: 'reviewing',
        engine: DEFAULT_ENGINE,
        slotId: null,
        queueOrder: 0,
        runs: [],
        activeRunId: null,
        externalWaitId: null,
        diffStat: null,
        question: null,
        replyDraft: null,
        feishuOrigin: null,
        attachments: [],
        notes: 'BigTaskHeaderCard 完整展示标题',
        createdAt: 1100,
        updatedAt: 1100
      }
    ]
  }
}

describe('hidden routing profiles, anti-explosion append, and negative feedback', () => {
  it('backfills hidden domainTags and recalls #29 for task status questions while detecting multi-req ambiguity', () => {
    const hydrated = ensureBoardRoutingProfiles(makeBoard(), 2000)
    const sub29 = hydrated.subtasks.find((s) => s.id === 'st-29')!
    expect(sub29.routingProfile?.domainTags).toContain('任务状态')
    expect(sub29.routingProfile?.domainTags).toContain('状态投影')

    const query =
      '帮我处理一下placetab里面所有的任务状态，目前的状态不对，我觉得这个应该交给orca自进化里面的某一个任务，miku判断一下'
    expect(hasMultiRequirementConflictOrMikuAsk(query, hydrated.requirements)).toBe(true)
    const candidates = recallTopRoutingCandidates(hydrated, { title: '', body: query, now: 2000 })
    expect(candidates[0]?.subtask.id).toBe('st-29')
    expect(detectExplicitSubtaskRef('#29 补一下自愈逻辑', hydrated)?.id).toBe('st-29')
  })

  it('appends turn without creating duplicate card and records negativeTags when user splits it back out', () => {
    const hydrated = ensureBoardRoutingProfiles(makeBoard(), 2000)
    const appended = appendTurnToSubtask(hydrated, {
      subtaskId: 'st-29',
      note: 'placetab 任务状态异常自愈',
      now: 2100
    })
    expect(appended.state.subtasks).toHaveLength(2)
    expect(appended.subtask.status).toBe('running')
    expect(appended.subtask.runs).toHaveLength(1)
    expect(appended.reusedSlot?.id).toBe('slot-evo')

    const split = splitAppendedTurnToNewSubtask(appended.state, {
      sourceSubtaskId: 'st-29',
      title: '导出周报快捷键',
      body: '增加周报导出快捷键',
      negativeTerms: ['周报导出', '快捷键'],
      now: 2200
    })
    expect(split.state.subtasks).toHaveLength(3)
    const updated29 = split.state.subtasks.find((s) => s.id === 'st-29')!
    expect(updated29.routingProfile?.negativeTags).toContain('周报导出')
    const recalled = recallTopRoutingCandidates(split.state, {
      title: '周报导出',
      body: '快捷键优化',
      now: 2300
    })
    expect(recalled[0]?.subtask.id).toBe(split.created.id)
  })

  it('auto-settles ephemeral query subtasks directly to done instead of cluttering reviewing', () => {
    const hydrated = ensureBoardRoutingProfiles(makeBoard(), 2000)
    const enqueued = enqueueSubtaskInBigTask(hydrated, {
      bigTaskId: 'bt-evo',
      title: '连通性测试',
      notes: 'placetab 测试一下',
      ephemeral: true,
      now: 2100
    })
    expect(enqueued.subtask.ephemeral).toBe(true)
    const boundState: OrchestrationBoardState = {
      ...enqueued.state,
      subtasks: enqueued.state.subtasks.map((s) =>
        s.id === enqueued.subtask.id
          ? {
              ...s,
              runs: s.runs.map((r) => ({
                ...r,
                sessionId: 'sess-evo',
                tabId: structuredAgentSessionTabId('sess-evo')
              }))
            }
          : s
      )
    }
    const settled = reconcileSubtasksWithLiveSessions(
      boundState,
      [
        {
          paneKey: chatPaneKey('sess-evo'),
          tabId: structuredAgentSessionTabId('sess-evo'),
          worktreeId: 'wt-orca',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2400
        }
      ],
      new Set(),
      2500
    )
    expect(settled.state.subtasks.find((s) => s.id === enqueued.subtask.id)?.status).toBe('done')
  })
})
