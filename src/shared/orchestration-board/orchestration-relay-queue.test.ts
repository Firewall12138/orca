import { describe, expect, it } from 'vitest'
import { boardWithPersistentSlot, enqueueBoundSubtask } from './orchestration-session.test-fixture'
import { appendTurnToSubtask } from './orchestration-routing-mutations'
import { collectSubtaskChainStacks } from './orchestration-subtask-chain'
import { completeSubtaskAndPromoteNext } from './orchestration-slot-scheduler'
import { reconcileSubtasksWithLiveSessions } from './orchestration-session-projection'
import { projectSessionRelays, relayKey, stackRelayItems } from './orchestration-relay-projection'
import { forkInstruction } from './orchestration-instructions'

function busyBoard() {
  const initial = boardWithPersistentSlot(null, null)
  const a = enqueueBoundSubtask(
    { ...initial, nextSeq: 41 },
    { bigTaskId: 'bt-1', title: '任务状态核对', now: 1000 },
    'current',
    'current-tab'
  )
  const old = {
    ...a.state.subtasks[0]!,
    id: 'old',
    seq: 29,
    title: '历史任务',
    status: 'reviewing' as const,
    slotId: null,
    activeRunId: 'old-run',
    runs: [
      {
        ...a.subtask.runs[0]!,
        id: 'old-run',
        sessionId: 'previous',
        tabId: 'previous-tab',
        endedAt: 900
      }
    ]
  }
  return { ...a.state, subtasks: [old, ...a.state.subtasks] }
}

describe('real queue intake with an already-bound chat', () => {
  it('stacks an idle task queued behind a busy one, retaining its original session', () => {
    const state = busyBoard()
    const result = appendTurnToSubtask(state, { subtaskId: 'old', note: '复验', now: 1100 })
    const stacks = collectSubtaskChainStacks(result.state.subtasks)
    expect(stacks).toHaveLength(1)
    expect(stacks[0]!.head.seq).toBe(41)
    expect(stacks[0]!.queued.map((s) => s.seq)).toEqual([29])
    expect(result.subtask.blockedBySubtaskId).toBe(stacks[0]!.head.id)
    const next = completeSubtaskAndPromoteNext(result.state, stacks[0]!.head.id, undefined, 2000)
    expect(next.promotedSubtaskId).toBe('old')
    expect(next.state.subtasks[0]!.runs.at(-1)?.sessionId).toBe('previous')
  })

  it('keeps two live follow-ups as two FIFO items without stealing the running turn', () => {
    const state = busyBoard()
    const owner = state.subtasks[1]!
    const first = appendTurnToSubtask(state, { subtaskId: owner.id, note: '复验', now: 1100 })
    const second = appendTurnToSubtask(first.state, {
      subtaskId: owner.id,
      note: '回帖',
      now: 1100
    })
    expect(second.subtask.pendingInstructions?.map((entry) => entry.text)).toEqual(['复验', '回帖'])
    expect(second.subtask.activeRunId).toBe(owner.activeRunId)
    expect(second.reusedSlot).toBeNull()
    const next = reconcileSubtasksWithLiveSessions(
      second.state,
      [
        {
          paneKey: 'chat',
          tabId: 'current-tab',
          worktreeId: 'wt-1',
          dotState: 'done',
          finishedAt: 1500,
          bucket: 'done',
          lastAgentMessage: '已核对'
        }
      ],
      new Set(),
      1600
    )
    expect(next.promotedSubtaskIds).toEqual([owner.id])
    expect(next.state.subtasks[1]!.runs.at(-1)?.instruction?.text).toBe('复验')
    expect(next.state.subtasks[1]!.pendingInstructions?.map((entry) => entry.text)).toEqual([
      '回帖'
    ])
  })

  it('projects pre-upgrade FIFO rows without guessing between two active heads or crossing groups', () => {
    const state = busyBoard()
    const queued = { ...state.subtasks[0]!, status: 'waiting' as const, queueOrder: 1 }
    const head = state.subtasks[1]!
    const other = { ...head, id: 'other', seq: 42 }
    expect(collectSubtaskChainStacks([queued, head])).toHaveLength(1)
    expect(collectSubtaskChainStacks([queued, head, other])).toHaveLength(3)
    expect(collectSubtaskChainStacks([queued, { ...head, bigTaskId: 'different' }])).toHaveLength(2)
    expect(collectSubtaskChainStacks([{ ...queued, externalWaitId: 'wait' }, head])).toHaveLength(2)
  })

  it('uses the same owner for the board, chat and scheduler when a parallel session exists', () => {
    const state = busyBoard()
    const queued = { ...state.subtasks[0]!, status: 'waiting' as const, queueOrder: 1 }
    const busy = enqueueBoundSubtask(
      { ...state, subtasks: [queued, state.subtasks[1]!] },
      { bigTaskId: 'bt-1', title: '独立并行', now: 1100 },
      'parallel',
      'parallel-tab'
    ).state
    const views = projectSessionRelays(busy)
    expect(views.get(relayKey('wt-1', 'current'))?.items.map((row) => row.id)).toEqual(['old'])
    expect(views.get(relayKey('wt-1', 'parallel'))?.items).toEqual([])
    const next = reconcileSubtasksWithLiveSessions(busy, [], new Set(), 1200)
    expect(next.state.subtasks[0]?.blockedBySubtaskId).toBe(state.subtasks[1]?.id)
    expect(next.promotedSubtaskIds).toHaveLength(0)
  })

  it('keeps both surfaces in the same order through a pause and urgent fork, scoped to the owning chat', () => {
    const busy = busyBoard()
    const owner = busy.subtasks[1]!
    const linked = appendTurnToSubtask(busy, { subtaskId: 'old', note: '先排队' }).state
    const first = appendTurnToSubtask(linked, { subtaskId: owner.id, note: '同一话题补图' })
    const paused = reconcileSubtasksWithLiveSessions(
      first.state,
      [
        {
          paneKey: 'chat',
          tabId: 'current-tab',
          worktreeId: 'wt-1',
          dotState: 'waiting',
          finishedAt: null,
          bucket: 'attention',
          askSummary: '请确认'
        }
      ],
      new Set(),
      1700
    ).state
    const board = stackRelayItems(collectSubtaskChainStacks(paused.subtasks)[0]!)
    const sessionKey = relayKey('wt-1', 'current')
    const chats = projectSessionRelays(paused)
    expect(board.map((item) => item.title)).toEqual(['同一话题补图', '#29 历史任务'])
    expect(chats.get(sessionKey)).toMatchObject({ seq: 41, paused: true, items: board })
    expect(chats.has(relayKey('wt-1', 'previous'))).toBe(false)
    expect(chats.has(relayKey('other', 'current'))).toBe(false)
    const fork = forkInstruction(paused, owner.id, first.pendingInstructionId!, {})!
    expect(
      projectSessionRelays(fork.state)
        .get(sessionKey)
        ?.items.map((item) => item.id)
    ).toEqual(['old'])
    expect(fork.subtask.runs[0]?.sessionId).toBeNull()
  })
})
