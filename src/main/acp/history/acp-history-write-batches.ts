import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { HistoryCatchUpBatchEntry } from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-history-catch-up'
import { createHistoryCatchUpBatches } from '../../native-chat/agent-session-wire/acquisition/structured-agent-session-history-catch-up-batches'

export async function finishAcpHistoryWrites(
  writes: readonly { key: string; entry: HistoryCatchUpBatchEntry }[],
  check: () => void,
  head: unknown
) {
  const batches = createHistoryCatchUpBatches(() => {})
  for (let index = 0; index < writes.length; index++) {
    check()
    const current = writes[index]!
    const next = writes[index + 1]
    const turn =
      current.entry.mutation.kind === 'item'
        ? readAgentJournalTurn(current.entry.mutation.body)
        : null
    const pairNext =
      turn !== null &&
      next !== undefined &&
      next.entry.mutation.kind === 'item' &&
      (turn.userItemId === current.key
        ? next.entry.mutation.turnScope.kind === 'turn' &&
          next.entry.mutation.turnScope.turnItemId === current.key
        : turn.userItemId === next.key)
    if (pairNext) {
      batches.pushGroup([current.entry, next.entry])
      index++
    } else if (current.entry.expected) {
      batches.revise(current.entry.mutation, current.entry.expected)
    } else {
      batches.push(current.entry.mutation)
    }
    await batches.pause()
  }
  check()
  return batches.size ? await batches.finish('acp-history-import', head) : null
}
