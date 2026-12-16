import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import type { OrchestrationBoardState } from './orchestration-board-types'
import { enqueueSubtaskInBigTask } from './orchestration-slot-scheduler'

export function boardWithPersistentSlot(
  sessionId: string | null,
  tabId: string | null,
  autoAdvanceQueue = true
): OrchestrationBoardState {
  return {
    ...createInitialOrchestrationBoardState(),
    autoAdvanceQueue,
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
        title: '看板自进化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-1',
            label: '主槽',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId,
            tabId,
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

export function enqueueBoundSubtask(
  state: OrchestrationBoardState,
  input: Parameters<typeof enqueueSubtaskInBigTask>[1],
  sessionId: string,
  tabId: string
) {
  const res = enqueueSubtaskInBigTask(state, input)
  const binding = { sessionId, tabId }
  const boundState: OrchestrationBoardState = {
    ...res.state,
    bigTasks: res.state.bigTasks.map((bt) =>
      bt.id !== input.bigTaskId
        ? bt
        : {
            ...bt,
            slots: bt.slots.map((s) => (s.id === res.subtask.slotId ? { ...s, ...binding } : s))
          }
    ),
    subtasks: res.state.subtasks.map((s) =>
      s.id !== res.subtask.id
        ? s
        : {
            ...s,
            runs: s.runs.map((r) => (r.id === s.activeRunId ? { ...r, ...binding } : r))
          }
    )
  }
  return { ...res, state: boundState }
}
