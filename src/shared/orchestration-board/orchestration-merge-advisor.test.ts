import { describe, expect, it } from 'vitest'
import { createInitialOrchestrationBoardState } from './orchestration-board-defaults'
import type { BigTaskItem, OrchestrationBoardState, SubtaskItem } from './orchestration-board-types'
import {
  computeMergeAdvisorFingerprint,
  detectHeuristicMergeCandidates,
  dismissMergeSuggestionInState,
  makeMergePairKey,
  pruneStaleMergeSuggestions
} from './orchestration-merge-advisor'
import {
  applyMergeReviewDecisions,
  parseMergeReviewDecisions
} from '../../main/orchestration-board/orchestration-board-merge-advisor-llm'

const DEFAULT_ENGINE = { agent: 'codex', model: 'llmbox/gpt-5.4', effort: 'high' } as const

function makeSubtask(
  overrides: Partial<SubtaskItem> & { id: string; seq: number; title: string }
): SubtaskItem {
  return {
    requirementId: 'req-1',
    bigTaskId: 'bt-1',
    notes: '',
    status: 'waiting',
    engine: { ...DEFAULT_ENGINE },
    slotId: null,
    queueOrder: 0,
    activeRunId: null,
    externalWaitId: null,
    diffStat: null,
    question: null,
    replyDraft: null,
    feishuOrigin: null,
    runs: [],
    attachments: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeBigTask(overrides: Partial<BigTaskItem> & { id: string; title: string }): BigTaskItem {
  return {
    requirementId: 'req-1',
    order: 0,
    topology: 'iterative_pool',
    defaultEngine: { ...DEFAULT_ENGINE },
    slots: [],
    pinnedFacts: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeState(overrides: Partial<OrchestrationBoardState>): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    requirements: [
      {
        id: 'req-1',
        name: 'Profile列表需求',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/wt-1',
        repoName: 'poi_api',
        branch: 'feat/profile-lists',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    bigTasks: [makeBigTask({ id: 'bt-1', title: '列表接口开发' })],
    subtasks: [],
    ...overrides
  }
}

describe('orchestration-merge-advisor', () => {
  it('detects subtask merge candidates sharing diff files or Feishu thread and keeps active target', () => {
    const sub1 = makeSubtask({
      id: 'sub-1',
      seq: 10,
      title: '修复 PlaceList 接口分页校验问题',
      status: 'running',
      diffStat: 'src/api/place_list_handler.go | 24 +++---'
    })
    const sub2 = makeSubtask({
      id: 'sub-2',
      seq: 11,
      title: '补充 PlaceList 分页边界单测',
      status: 'waiting',
      diffStat: 'src/api/place_list_handler.go | 12 ++--'
    })
    const unrelated = makeSubtask({
      id: 'sub-3',
      seq: 12,
      title: '创建列表改用系统通用 Emoji 图标',
      status: 'waiting'
    })
    const state = makeState({ subtasks: [sub1, sub2, unrelated] })
    const candidates = detectHeuristicMergeCandidates(state, 2000)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.kind).toBe('subtask_merge')
    expect(candidates[0]?.sourceId).toBe('sub-2')
    expect(candidates[0]?.targetId).toBe('sub-1')
    expect(candidates[0]?.sharedSignals.some((s) => s.includes('place_list_handler.go'))).toBe(true)
  })

  it('detects overlapping BigTask tracks within the same requirement', () => {
    const bt1 = makeBigTask({ id: 'bt-1', title: '飞书派单与话题回复联调', order: 0 })
    const bt2 = makeBigTask({ id: 'bt-2', title: '飞书派单话题回复修复', order: 1 })
    const sub = makeSubtask({ id: 'sub-1', seq: 1, title: '主任务', bigTaskId: 'bt-1' })
    const state = makeState({ bigTasks: [bt1, bt2], subtasks: [sub] })
    const candidates = detectHeuristicMergeCandidates(state, 2000)
    const btCand = candidates.find((c) => c.kind === 'big_task_merge')
    expect(btCand).toBeDefined()
    expect(btCand?.sourceId).toBe('bt-2')
    expect(btCand?.targetId).toBe('bt-1')
  })

  it('maintains stable fingerprint when open tasks are unchanged and updates on status change', () => {
    const sub1 = makeSubtask({ id: 'sub-1', seq: 1, title: '任务 A', status: 'waiting' })
    const s1 = makeState({ subtasks: [sub1] })
    const s2 = makeState({ subtasks: [{ ...sub1 }] })
    const s3 = makeState({ subtasks: [{ ...sub1, status: 'done' }] })
    expect(computeMergeAdvisorFingerprint(s1)).toBe(computeMergeAdvisorFingerprint(s2))
    expect(computeMergeAdvisorFingerprint(s1)).not.toBe(computeMergeAdvisorFingerprint(s3))
  })

  it('dismisses a suggestion persistently and records mutual negativeTags on subtasks', () => {
    const subA = makeSubtask({ id: 'sub-a', seq: 1, title: 'ProfileAPI 实验拦截改造' })
    const subB = makeSubtask({ id: 'sub-b', seq: 2, title: 'PlaceList Emoji 通用图标支持' })
    const pairKey = makeMergePairKey('subtask_merge', subA.id, subB.id)
    const state = makeState({
      subtasks: [subA, subB],
      mergeAdvisor: {
        lastScannedAt: 1000,
        lastBoardFingerprint: 'fp',
        dismissedPairKeys: [],
        suggestions: [
          {
            id: 'ms-1',
            pairKey,
            kind: 'subtask_merge',
            requirementId: 'req-1',
            requirementName: 'Profile列表需求',
            sourceId: subB.id,
            sourceLabel: '#2 PlaceList Emoji 通用图标支持',
            targetId: subA.id,
            targetLabel: '#1 ProfileAPI 实验拦截改造',
            confidence: 0.8,
            reason: '测试',
            sharedSignals: [],
            detectedAt: 1000,
            mode: 'heuristic'
          }
        ]
      }
    })
    const next = dismissMergeSuggestionInState(state, pairKey, 3000)
    expect(next.mergeAdvisor?.suggestions).toHaveLength(0)
    expect(next.mergeAdvisor?.dismissedPairKeys).toContain(pairKey)
    const updatedA = next.subtasks.find((s) => s.id === subA.id)
    const updatedB = next.subtasks.find((s) => s.id === subB.id)
    expect(updatedA?.routingProfile?.negativeTags.length).toBeGreaterThan(0)
    expect(updatedB?.routingProfile?.negativeTags.length).toBeGreaterThan(0)
  })

  it('prunes stale suggestions when a referenced subtask is completed', () => {
    const pairKey = makeMergePairKey('subtask_merge', 'sub-1', 'sub-2')
    const state = makeState({
      subtasks: [
        makeSubtask({ id: 'sub-1', seq: 1, title: 'A', status: 'done' }),
        makeSubtask({ id: 'sub-2', seq: 2, title: 'B', status: 'waiting' })
      ],
      mergeAdvisor: {
        lastScannedAt: 1000,
        lastBoardFingerprint: 'fp',
        dismissedPairKeys: [],
        suggestions: [
          {
            id: 'ms-1',
            pairKey,
            kind: 'subtask_merge',
            requirementId: 'req-1',
            requirementName: 'Profile列表需求',
            sourceId: 'sub-2',
            sourceLabel: '#2 B',
            targetId: 'sub-1',
            targetLabel: '#1 A',
            confidence: 0.85,
            reason: 'test',
            sharedSignals: [],
            detectedAt: 1000,
            mode: 'heuristic'
          }
        ]
      }
    })
    const pruned = pruneStaleMergeSuggestions(state)
    expect(pruned.mergeAdvisor?.suggestions).toHaveLength(0)
  })

  it('parses LLM review JSON and honors direction flips and confidence floor', () => {
    const pairKey = makeMergePairKey('subtask_merge', 'sub-1', 'sub-2')
    const candidates = [
      {
        pairKey,
        kind: 'subtask_merge' as const,
        requirementId: 'req-1',
        requirementName: '需求A',
        sourceId: 'sub-2',
        sourceLabel: '#2 源任务',
        targetId: 'sub-1',
        targetLabel: '#1 目标任务',
        score: 3.5,
        confidence: 0.82,
        reason: '规则理由',
        sharedSignals: ['同飞书话题']
      }
    ]
    const parsed = parseMergeReviewDecisions(
      JSON.stringify({
        decisions: [
          {
            pairKey,
            shouldMerge: true,
            sourceId: 'sub-1',
            targetId: 'sub-2',
            confidence: 0.91,
            reason: '同属一次分页缺陷修复闭环'
          }
        ]
      })
    )
    expect(parsed).toHaveLength(1)
    const items = applyMergeReviewDecisions(candidates, parsed!, 5000)
    expect(items).toHaveLength(1)
    expect(items[0]?.sourceId).toBe('sub-1')
    expect(items[0]?.targetId).toBe('sub-2')
    expect(items[0]?.mode).toBe('llm')
    expect(items[0]?.reason).toBe('同属一次分页缺陷修复闭环')
  })
})
