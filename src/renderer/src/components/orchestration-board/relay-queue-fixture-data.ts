import { appendTurnToSubtask } from '../../../../shared/orchestration-board/orchestration-routing-mutations'
import { buildOrchestrationFixtureState } from './orchestration-workbench-fixture-data'

export function buildRelayQueueFixture(paused = false) {
  const state = buildOrchestrationFixtureState()
  const owner = state.subtasks.find((sub) => sub.id === 'st-2')!
  const previous = state.subtasks.find((sub) => sub.id === 'st-1')!
  owner.seq = 41
  owner.title = '核对任务状态'
  owner.pendingInstructions = []
  previous.seq = 29
  previous.title = '原生会话同步与自动接力'
  previous.status = 'reviewing'
  previous.queueOrder = 0
  const waiting = appendTurnToSubtask(state, { subtaskId: previous.id, note: '复验' })
  const result = appendTurnToSubtask(waiting.state, {
    subtaskId: owner.id,
    note: '复核任务状态与会话投影'
  })
  if (paused) {
    result.subtask.status = 'awaiting_reply'
  }
  return result.state
}
