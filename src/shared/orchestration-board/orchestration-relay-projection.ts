import type { OrchestrationBoardState } from './orchestration-board-types'
import {
  buildSessionOwnerMap,
  latestSessionIdentity
} from './orchestration-session-owner-resolution'
import { collectSubtaskChainStacks, type SubtaskChainStack } from './orchestration-subtask-chain'

export type RelayItem = {
  id: string
  kind: 'task' | 'instruction' | 'native'
  ownerId: string
  title: string
  detail?: string
  attachments?: string[]
}

export type SessionRelay = {
  taskId: string
  seq: number
  paused: boolean
  items: readonly RelayItem[]
}

export function relayKey(worktreeId: string, sessionId: string): string {
  return JSON.stringify([worktreeId, sessionId])
}

export function stackRelayItems({ head, queued }: SubtaskChainStack): RelayItem[] {
  const items: RelayItem[] = []
  for (const sub of [head, ...queued]) {
    if (sub !== head) {
      items.push({ kind: 'task', id: sub.id, ownerId: sub.id, title: `#${sub.seq} ${sub.title}` })
    }
    for (const instruction of sub.pendingInstructions ?? []) {
      items.push({
        kind: 'instruction',
        id: instruction.id,
        ownerId: sub.id,
        title: sub === head ? instruction.title : `#${sub.seq} · ${instruction.title}`,
        detail: instruction.text,
        attachments: instruction.attachments.map((attachment) => attachment.name)
      })
    }
  }
  return items
}

export function projectSessionRelays(state: OrchestrationBoardState): Map<string, SessionRelay> {
  const owners = buildSessionOwnerMap(state)
  const worktrees = new Map(state.requirements.map((req) => [req.id, req.worktreeId]))
  const result = new Map<string, SessionRelay>()
  for (const stack of collectSubtaskChainStacks(state.subtasks, state.bigTasks)) {
    const { head } = stack
    if (head.status === 'done' || head.status === 'waiting' || head.ephemeral) {
      continue
    }
    const worktree = worktrees.get(head.requirementId)
    const { sessionId } = latestSessionIdentity(head, state.bigTasks)
    if (!worktree || !sessionId || owners.get(sessionId) !== head.id) {
      continue
    }
    const items = stackRelayItems(stack)
    if (!items.length && head.status === 'reviewing') {
      continue
    }
    result.set(relayKey(worktree, sessionId), {
      taskId: head.id,
      seq: head.seq,
      paused:
        head.status !== 'running' ||
        Boolean(head.externalWaitId) ||
        state.autoAdvanceQueue === false,
      items
    })
  }
  return result
}
