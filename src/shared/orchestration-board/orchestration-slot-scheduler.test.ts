import { describe, expect, it } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import {
  absorbOrDiscardSubtask,
  acceptAllRecognizedStaging,
  completeSubtaskAndPromoteNext,
  enqueueSubtaskInBigTask,
  mergeBigTasksWithArchive,
  mergeSubtasksWithArchive,
  reorderBigTasks,
  restoreArchiveSnapshot,
  triggerUrgentParallelSlot
} from './orchestration-slot-scheduler'
import type { OrchestrationBoardState } from './orchestration-board-types'

function seededBoard(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-1',
    requirements: [
      {
        id: 'req-1',
        name: 'place-tab',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/wt-1',
        repoName: 'local_review_sdd',
        branch: 'feat/place-tab',
        assignedBotId: 'bot-yuki',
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
        title: '离线数据查验',
        topology: 'iterative_pool',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-1',
            label: '主对话 #1',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: 'sess-hot-1',
            tabId: 'tab-hot-1',
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'bt-2',
        requirementId: 'req-1',
        title: '接口与联调',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-2',
            label: '主对话 #1',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: null,
            tabId: null,
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: ['D-001 保留旧兼容字段'],
        order: 1,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration hot-slot scheduler', () => {
  it('opens a dedicated fresh session per subtask while using slots purely for concurrency and FIFO promotion', () => {
    const first = enqueueSubtaskInBigTask(seededBoard(), {
      bigTaskId: 'bt-1',
      title: '查 Hive 分区',
      now: 2000
    })
    expect(first.subtask.status).toBe('running')
    expect(first.subtask.slotId).toBe('slot-1')
    expect(first.subtask.runs[0]?.triggerKind).toBe('initial')
    expect(first.subtask.runs[0]?.sessionId).toBeNull()

    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '改 Dorado SQL',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })
    expect(second.subtask.status).toBe('waiting')
    expect(second.subtask.blockedBySubtaskId).toBe(first.subtask.id)
    expect(second.subtask.queueOrder).toBe(1)
    expect(second.reusedSlot).toBeNull()

    const completed = completeSubtaskAndPromoteNext(second.state, first.subtask.id, undefined, 2200)
    expect(completed.promotedSubtaskId).toBe(second.subtask.id)
    const promoted = completed.state.subtasks.find((s) => s.id === second.subtask.id)!
    expect(promoted.status).toBe('running')
    expect(promoted.slotId).toBe('slot-1')
    expect(promoted.runs[0]?.triggerKind).toBe('initial')
    expect(promoted.runs[0]?.sessionId).toBeNull()
  })

  it('spawns a temporary slot on urgent override and reclaims it into BigTask memory on done', () => {
    const first = enqueueSubtaskInBigTask(seededBoard(), {
      bigTaskId: 'bt-1',
      title: '任务A',
      now: 2000
    })
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务B',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })
    const urgent = triggerUrgentParallelSlot(second.state, {
      subtaskId: second.subtask.id,
      engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
      note: '线上急查',
      now: 2200
    })
    expect(urgent.tempSlot.kind).toBe('temporary')
    expect(urgent.state.bigTasks[0].slots).toHaveLength(2)

    const done = completeSubtaskAndPromoteNext(
      urgent.state,
      second.subtask.id,
      '定位分区延迟',
      2300
    )
    expect(done.state.bigTasks[0].slots).toHaveLength(1)
    expect(done.state.bigTasks[0].pinnedFacts).toContain('定位分区延迟')
  })

  it('preserves full lossless snapshots on BigTask merge, Subtask merge, and discard, and restores cleanly', () => {
    const s1 = enqueueSubtaskInBigTask(seededBoard(), {
      bigTaskId: 'bt-1',
      title: '查表',
      now: 2000
    })
    const s2 = enqueueSubtaskInBigTask(s1.state, { bigTaskId: 'bt-2', title: '查接口', now: 2100 })

    const reordered = reorderBigTasks(s2.state, 'bt-2', 'bt-1', 'before')
    expect(reordered.bigTasks.find((b) => b.id === 'bt-2')?.order).toBe(0)

    const mergedBt = mergeBigTasksWithArchive(reordered, {
      sourceId: 'bt-1',
      targetId: 'bt-2',
      reason: '同属一条主链路',
      now: 2200
    })
    expect(mergedBt.bigTasks).toHaveLength(1)
    expect(mergedBt.archive[0]?.kind).toBe('merged_big_task')
    expect(mergedBt.subtasks.every((s) => s.bigTaskId === 'bt-2')).toBe(true)

    const restoredBt = restoreArchiveSnapshot(mergedBt, mergedBt.archive[0].id, 2300)
    expect(restoredBt.bigTasks).toHaveLength(2)
    expect(restoredBt.subtasks.some((s) => s.bigTaskId === 'bt-1')).toBe(true)

    const mergedSub = mergeSubtasksWithArchive(restoredBt, {
      sourceId: s1.subtask.id,
      targetId: s2.subtask.id,
      reason: '合并线索',
      now: 2400
    })
    expect(mergedSub.subtasks).toHaveLength(1)
    expect(mergedSub.archive[0]?.kind).toBe('merged_subtask')
    const keptTarget = mergedSub.subtasks.find((s) => s.id === s2.subtask.id)!
    expect(keptTarget.routingProfile).toBeDefined()
    expect(keptTarget.activeRunId).toBe(s2.subtask.activeRunId)

    const discarded = absorbOrDiscardSubtask(mergedSub, {
      subtaskId: s2.subtask.id,
      mode: 'absorb',
      reason: '已验证上线',
      now: 2500
    })
    expect(discarded.subtasks).toHaveLength(0)
    expect(discarded.archive[0]?.kind).toBe('absorbed_subtask')
    const restoredSub = restoreArchiveSnapshot(discarded, discarded.archive[0].id, 2600)
    expect(restoredSub.subtasks).toHaveLength(1)
  })

  it('restores removed instructions in one chain and preserves progress since a big-task merge', () => {
    const a = enqueueSubtaskInBigTask(seededBoard(), { bigTaskId: 'bt-1', title: 'A', now: 1000 })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: 'B',
      blockedBySubtaskId: a.subtask.id,
      now: 1100
    })
    const c = enqueueSubtaskInBigTask(b.state, {
      bigTaskId: 'bt-1',
      title: 'C',
      blockedBySubtaskId: b.subtask.id,
      now: 1200
    })
    const removed = absorbOrDiscardSubtask(c.state, { subtaskId: b.subtask.id, mode: 'delete' })
    const restored = restoreArchiveSnapshot(removed, removed.archive[0]!.id)
    expect(restored.subtasks.find((sub) => sub.id === c.subtask.id)?.blockedBySubtaskId).toBe(
      b.subtask.id
    )
    const merged = mergeBigTasksWithArchive(restored, { sourceId: 'bt-1', targetId: 'bt-2' })
    const completed = completeSubtaskAndPromoteNext(merged, a.subtask.id).state
    const resumed = restoreArchiveSnapshot(completed, merged.archive[0]!.id)
    expect(resumed.subtasks.find((sub) => sub.id === a.subtask.id)?.status).toBe('done')
    const current = resumed.subtasks.find((sub) => sub.id === b.subtask.id)!
    expect(current.status).toBe('running')
    expect(
      resumed.bigTasks
        .find((bt) => bt.id === current.bigTaskId)
        ?.slots.find((slot) => slot.id === current.slotId)?.busySubtaskId
    ).toBe(current.id)
  })

  it('batch-accepts recognized staging cards without moving unrecognized ones', () => {
    const board = seededBoard()
    board.stagingCards = [
      {
        id: 'stg-1',
        title: '已识别反馈',
        body: 'place-tab 报错',
        attachments: [],
        source: 'feishu',
        requirementId: null,
        suggestion: {
          requirementId: 'req-1',
          requirementName: 'place-tab',
          confidence: 0.92,
          reason: '命中需求关键词'
        },
        classifying: false,
        feishuOrigin: null,
        createdAt: 1000
      },
      {
        id: 'stg-2',
        title: '未知新反馈',
        body: '新想法',
        attachments: [],
        source: 'local',
        requirementId: null,
        suggestion: null,
        classifying: false,
        feishuOrigin: null,
        createdAt: 1001
      }
    ]
    const result = acceptAllRecognizedStaging(board)
    expect(result.movedCount).toBe(1)
    expect(result.state.stagingCards[0]?.requirementId).toBe('req-1')
    expect(result.state.stagingCards[1]?.requirementId).toBeNull()
  })
})
