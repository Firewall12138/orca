import { describe, expect, it } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import type { OrchestrationBoardState } from './orchestration-board-types'
import {
  attachSubtaskToChain,
  collectSubtaskChainStacks,
  completeSubtaskAndPromoteNext,
  enqueueSubtaskInBigTask,
  triggerUrgentParallelSlot
} from './orchestration-slot-scheduler'
import { promoteChainedChildAfterParent } from './orchestration-board-transitions'

function seededState(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-1',
    requirements: [
      {
        id: 'req-1',
        name: '刷数需求',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/wt-1',
        repoName: 'poi_api',
        branch: 'feat/refresh',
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
        title: '批量刷数',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-1',
            label: '主对话 #1',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: null,
            tabId: null,
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration-subtask-chain (1:1 serial stacks)', () => {
  it('starts independent subtasks immediately in parallel without waiting column', () => {
    const a = enqueueSubtaskInBigTask(seededState(), {
      bigTaskId: 'bt-1',
      title: '刷数1',
      now: 1000
    })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: '独立改文案',
      now: 1100
    })
    expect(a.subtask.status).toBe('running')
    expect(b.subtask.status).toBe('running')
    expect(b.subtask.blockedBySubtaskId).toBeUndefined()
  })

  it('enforces strict 1-parent -> 1-child tail chaining (A -> B -> C) and stacks them under head', () => {
    const a = enqueueSubtaskInBigTask(seededState(), {
      bigTaskId: 'bt-1',
      title: '刷数1',
      now: 1000
    })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: '刷数2',
      blockedBySubtaskId: a.subtask.id,
      now: 1100
    })
    // Queuing C behind A automatically appends C behind B so 1 parent has at most 1 child.
    const c = enqueueSubtaskInBigTask(b.state, {
      bigTaskId: 'bt-1',
      title: '刷数3',
      blockedBySubtaskId: a.subtask.id,
      now: 1200
    })
    expect(b.subtask.blockedBySubtaskId).toBe(a.subtask.id)
    expect(c.subtask.blockedBySubtaskId).toBe(b.subtask.id)

    const stacks = collectSubtaskChainStacks(c.state.subtasks)
    expect(stacks).toHaveLength(1)
    expect(stacks[0]?.head.id).toBe(a.subtask.id)
    expect(stacks[0]?.queued.map((s) => s.id)).toEqual([b.subtask.id, c.subtask.id])
  })

  it('moves the whole stack together when head enters awaiting_reply', () => {
    const a = enqueueSubtaskInBigTask(seededState(), {
      bigTaskId: 'bt-1',
      title: '刷数1',
      now: 1000
    })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: '刷数2',
      blockedBySubtaskId: a.subtask.id,
      now: 1100
    })
    const attentionState: OrchestrationBoardState = {
      ...b.state,
      subtasks: b.state.subtasks.map((s) =>
        s.id === a.subtask.id ? { ...s, status: 'awaiting_reply' } : s
      )
    }
    const stacks = collectSubtaskChainStacks(attentionState.subtasks)
    expect(stacks).toHaveLength(1)
    expect(stacks[0]?.head.status).toBe('awaiting_reply')
    expect(stacks[0]?.queued.map((s) => s.id)).toEqual([b.subtask.id])
  })

  it('splices middle card cleanly when urgently forked in parallel (A -> B -> C becomes A -> C + parallel B)', () => {
    const a = enqueueSubtaskInBigTask(seededState(), {
      bigTaskId: 'bt-1',
      title: '刷数1',
      now: 1000
    })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: '刷数2',
      blockedBySubtaskId: a.subtask.id,
      now: 1100
    })
    const c = enqueueSubtaskInBigTask(b.state, {
      bigTaskId: 'bt-1',
      title: '刷数3',
      blockedBySubtaskId: b.subtask.id,
      now: 1200
    })
    const urgentB = triggerUrgentParallelSlot(c.state, { subtaskId: b.subtask.id, now: 1300 })
    const updatedB = urgentB.state.subtasks.find((s) => s.id === b.subtask.id)!
    const updatedC = urgentB.state.subtasks.find((s) => s.id === c.subtask.id)!
    expect(updatedB.status).toBe('running')
    expect(updatedB.blockedBySubtaskId).toBeNull()
    expect(updatedC.status).toBe('waiting')
    expect(updatedC.blockedBySubtaskId).toBe(a.subtask.id)

    const stacks = collectSubtaskChainStacks(urgentB.state.subtasks)
    expect(stacks).toHaveLength(2)
    const stackA = stacks.find((st) => st.head.id === a.subtask.id)
    expect(stackA?.queued.map((s) => s.id)).toEqual([c.subtask.id])
  })

  it('advances B while keeping C stacked under B when A finishes, and prevents cyclic attach', () => {
    const a = enqueueSubtaskInBigTask(seededState(), {
      bigTaskId: 'bt-1',
      title: '刷数1',
      now: 1000
    })
    const b = enqueueSubtaskInBigTask(a.state, {
      bigTaskId: 'bt-1',
      title: '刷数2',
      blockedBySubtaskId: a.subtask.id,
      now: 1100
    })
    const c = enqueueSubtaskInBigTask(b.state, {
      bigTaskId: 'bt-1',
      title: '刷数3',
      blockedBySubtaskId: b.subtask.id,
      now: 1200
    })
    // Cycle guard: attaching A behind its descendant C is a no-op.
    const cyclic = attachSubtaskToChain(c.state, { sourceId: a.subtask.id, anchorId: c.subtask.id })
    expect(cyclic).toBe(c.state)

    // Auto-advance when A settles into reviewing.
    const promoted = promoteChainedChildAfterParent(c.state, a.subtask.id, 1400)
    expect(promoted.promotedSubtaskId).toBe(b.subtask.id)
    const nextB = promoted.state.subtasks.find((s) => s.id === b.subtask.id)!
    const nextC = promoted.state.subtasks.find((s) => s.id === c.subtask.id)!
    expect(nextB.status).toBe('running')
    expect(nextB.blockedBySubtaskId).toBeNull()
    expect(nextC.status).toBe('waiting')
    expect(nextC.blockedBySubtaskId).toBe(b.subtask.id)

    // Completing B promotes C.
    const doneB = completeSubtaskAndPromoteNext(promoted.state, b.subtask.id, undefined, 1500)
    expect(doneB.promotedSubtaskId).toBe(c.subtask.id)
    expect(doneB.state.subtasks.find((s) => s.id === c.subtask.id)?.status).toBe('running')
  })
})
