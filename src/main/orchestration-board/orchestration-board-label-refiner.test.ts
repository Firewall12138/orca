import { describe, expect, it } from 'vitest'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { healSharedSessionSubtasks } from '../../shared/orchestration-board/orchestration-shared-session-heal'
import {
  diffManualNamingCorrections,
  MAX_GUMI_NAMING_CORRECTIONS,
  upsertGumiNamingCorrectionText
} from './orchestration-board-gumi-naming'
import {
  parseTaskLabelRefineJson,
  runTaskLabelRefinement
} from './orchestration-board-label-refiner'

function makeBoard(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    requirements: [
      {
        id: 'req-1',
        name: 'place_tab',
        repoName: 'local_review_sdd',
        branch: 'feat/place-tab',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/wt-1',
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-1',
        requirementId: 'req-1',
        title: '主链路开发',
        topology: 'dag',
        defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
        slots: [
          {
            id: 'slot-1',
            label: '主槽',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: 'sess-shared-1',
            tabId: 'tab-shared-1',
            engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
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
        id: 'st-18',
        seq: 18,
        bigTaskId: 'bt-1',
        requirementId: 'req-1',
        title: '推进 5 仓 MR 过检与跟车',
        notes: 'MR 过检记录',
        status: 'done',
        queueOrder: 0,
        slotId: null,
        engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
        diffStat: '',
        replyDraft: '',
        attachments: [],
        runs: [
          {
            id: 'run-18',
            engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
            triggerKind: 'initial',
            sessionId: 'sess-shared-1',
            tabId: 'tab-shared-1',
            startedAt: 1000,
            endedAt: 1100,
            summary: 'initial'
          }
        ],
        activeRunId: 'run-18',
        question: null,
        externalWaitId: null,
        feishuOrigin: null,
        createdAt: 1000,
        updatedAt: 1100
      },
      {
        id: 'st-21',
        seq: 21,
        bigTaskId: 'bt-1',
        requirementId: 'req-1',
        title: '搭建业务监控大盘与告警规则',
        notes: '监控告警方案',
        status: 'reviewing',
        queueOrder: 0,
        slotId: null,
        engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
        diffStat: '',
        replyDraft: '',
        attachments: [],
        runs: [
          {
            id: 'run-21',
            engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
            triggerKind: 'reopen',
            sessionId: 'sess-shared-1',
            tabId: 'tab-shared-1',
            startedAt: 2000,
            endedAt: 2100,
            summary: 'reopen'
          }
        ],
        activeRunId: 'run-21',
        question: null,
        externalWaitId: null,
        feishuOrigin: null,
        createdAt: 1500,
        updatedAt: 2100
      }
    ]
  }
}

describe('shared-session healing & fast task label refiner', () => {
  it('merges legacy shared-session sibling subtasks into the authoritative owner with archive snapshots and clears idle slot pointers', () => {
    const initial = makeBoard()
    const { state: healed, mergedSessionIds } = healSharedSessionSubtasks(initial, 3000)
    expect(mergedSessionIds).toEqual(['sess-shared-1'])
    expect(healed.subtasks.map((s) => s.seq)).toEqual([21])
    expect(healed.subtasks[0]?.notes).toContain('合并自 #18')
    expect(healed.archive).toHaveLength(1)
    expect(healed.archive[0]?.kind).toBe('merged_subtask')
    expect(healed.bigTasks[0]?.slots[0]?.sessionId).toBeNull()
    expect(healed.bigTasks[0]?.slots[0]?.tabId).toBeNull()

    // Idempotent on second run.
    const second = healSharedSessionSubtasks(healed, 4000)
    expect(second.mergedSessionIds).toEqual([])
    expect(second.state.subtasks).toHaveLength(1)
  })

  it('refines reused subtask title/summary and generic bigTask title via fast LLM while respecting concurrent manual renames', async () => {
    let live = makeBoard()
    const res = await runTaskLabelRefinement(
      {
        mode: 'subtask_and_big_task',
        bigTaskId: 'bt-1',
        subtaskId: 'st-21',
        newInstruction: '<p>@_user_1 顺便把客态 TCC 发布单和 Argos 告警一起核对</p>'
      },
      {
        getState: async () => live,
        mutate: async (updater) => {
          live = updater(live)
          return live
        },
        runLlm: async () =>
          JSON.stringify({
            subtaskTitle: '监控告警与客态 TCC 联调核对',
            subtaskSummary: '核对 Argos 11 条告警指标并打开客态 TCC 发布单',
            domainTags: ['监控', 'TCC', 'Argos'],
            shouldUpdateBigTaskTitle: true,
            bigTaskTitle: '发布与监控告警推进'
          })
      }
    )
    expect(res.ok).toBe(true)
    expect(res.updatedSubtask).toBe(true)
    expect(res.updatedBigTask).toBe(true)
    expect(live.subtasks.find((s) => s.id === 'st-21')?.title).toBe('监控告警与客态 TCC 联调核对')
    expect(live.subtasks.find((s) => s.id === 'st-21')?.routingProfile?.scopeSummary).toBe(
      '核对 Argos 11 条告警指标并打开客态 TCC 发布单'
    )
    expect(live.bigTasks[0]?.title).toBe('发布与监控告警推进')

    // Concurrent user rename must not be overwritten.
    const parsed = parseTaskLabelRefineJson(
      '{"subtaskTitle":"<p>新标题</p>","subtaskSummary":"摘要","domainTags":["API"],"shouldUpdateBigTaskTitle":false,"bigTaskTitle":""}'
    )
    expect(parsed?.subtaskTitle).toBe('新标题')
  })

  it('injects intake Bot naming memory hints, detects manual title corrections, and caps [命名纠偏] rows at 15', async () => {
    let live = makeBoard()
    let capturedPrompt = ''
    await runTaskLabelRefinement(
      {
        mode: 'subtask_and_big_task',
        bigTaskId: 'bt-1',
        subtaskId: 'st-21',
        newInstruction: '补齐客态 TCC 校验'
      },
      {
        gumiMemoryHints: ['[命名纠偏] 「客态配置」应精炼为「Profile 客态 TCC」'],
        getState: async () => live,
        mutate: async (updater) => {
          live = updater(live)
          return live
        },
        runLlm: async (prompt) => {
          capturedPrompt = prompt
          return JSON.stringify({
            subtaskTitle: 'Profile 客态 TCC 与监控告警',
            subtaskSummary: '核对 Argos 告警指标并校验 Profile 客态 TCC',
            domainTags: ['TCC', '监控'],
            shouldUpdateBigTaskTitle: false,
            bigTaskTitle: ''
          })
        }
      }
    )
    expect(capturedPrompt).toContain('[命名纠偏] 「客态配置」应精炼为「Profile 客态 TCC」')

    // Manual rename of auto-refined title triggers naming correction; unrelated rename does not.
    const tracked = new Map<string, string>([['subtask:st-21', 'Profile 客态 TCC 与监控告警']])
    const renamedBoard: OrchestrationBoardState = {
      ...live,
      subtasks: live.subtasks.map((s) =>
        s.id === 'st-21' ? { ...s, title: 'Argos 监控与客态 TCC 联调' } : s
      )
    }
    expect(diffManualNamingCorrections(live, renamedBoard, tracked)).toEqual([
      {
        kind: 'subtask',
        autoTitle: 'Profile 客态 TCC 与监控告警',
        userTitle: 'Argos 监控与客态 TCC 联调'
      }
    ])
    expect(tracked.has('subtask:st-21')).toBe(false)

    // Cap [命名纠偏] at 15 while preserving owner facts and deduplicating same topic.
    let mem = '# Memory\n\n- (2026-12-01) 主人手动规则：不要删我\n'
    for (let i = 1; i <= 18; i += 1) {
      mem = upsertGumiNamingCorrectionText(mem, {
        kind: 'subtask',
        autoTitle: `旧自动标题${i}`,
        userTitle: `精炼标题${i}`,
        at: 1700000000000 + i * 1000
      })
    }
    const namingRows = mem.split('\n').filter((line) => line.includes('[命名纠偏]'))
    expect(namingRows).toHaveLength(MAX_GUMI_NAMING_CORRECTIONS)
    expect(mem).toContain('主人手动规则：不要删我')
  })
})
