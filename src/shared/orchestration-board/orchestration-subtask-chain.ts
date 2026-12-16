import type {
  BigTaskItem,
  OrchestrationBoardState,
  SubtaskItem,
  SubtaskStatus
} from './orchestration-board-types'
import { releaseSubtaskSlotInBigTasks } from './orchestration-board-transitions'
import { normalizeQueueOrders } from './orchestration-slot-scheduler'

export type SubtaskChainStack = {
  head: SubtaskItem
  queued: SubtaskItem[]
}

/** Follow the unique waiting child link (`blockedBySubtaskId`) to find the tail of a 1:1 chain. */
export function findChainTail(
  subtasks: readonly SubtaskItem[],
  anchorId: string
): SubtaskItem | null {
  const byId = new Map(subtasks.map((s) => [s.id, s]))
  let current = byId.get(anchorId) ?? null
  if (!current) {
    return null
  }
  const visited = new Set<string>([current.id])
  while (true) {
    const nextChild = subtasks
      .filter(
        (s) => s.blockedBySubtaskId === current!.id && s.status === 'waiting' && !visited.has(s.id)
      )
      .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)[0]
    if (!nextChild) {
      return current
    }
    visited.add(nextChild.id)
    current = nextChild
  }
}

/** Return the unique direct waiting child blocked by `parentId` (strict 1-parent -> 1-child). */
export function findDirectWaitingChild(
  subtasks: readonly SubtaskItem[],
  parentId: string
): SubtaskItem | null {
  return (
    subtasks
      .filter((s) => s.blockedBySubtaskId === parentId && s.status === 'waiting')
      .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)[0] ?? null
  )
}

/** Check whether `candidateDescendantId` already lies downstream of `ancestorId`. */
function isDescendantInChain(
  subtasks: readonly SubtaskItem[],
  ancestorId: string,
  candidateDescendantId: string
): boolean {
  const byId = new Map(subtasks.map((s) => [s.id, s]))
  let cur = byId.get(candidateDescendantId) ?? null
  const visited = new Set<string>()
  while (cur?.blockedBySubtaskId) {
    if (cur.blockedBySubtaskId === ancestorId) {
      return true
    }
    if (visited.has(cur.id)) {
      break
    }
    visited.add(cur.id)
    cur = byId.get(cur.blockedBySubtaskId) ?? null
  }
  return false
}

/**
 * Splice `removedId` out of any serial chain so `A -> B -> C` cleanly heals to `A -> C`
 * when `B` is urgently forked, merged, absorbed, or deleted.
 */
export function spliceSubtaskOutOfChain(
  subtasks: readonly SubtaskItem[],
  removedId: string,
  now: number
): SubtaskItem[] {
  const removed = subtasks.find((s) => s.id === removedId)
  if (!removed) {
    return [...subtasks]
  }
  const parentId = removed.blockedBySubtaskId ?? null
  let changed = false
  const next = subtasks.map((item) => {
    if (item.id === removedId && item.blockedBySubtaskId) {
      changed = true
      return { ...item, blockedBySubtaskId: null, updatedAt: now }
    }
    if (item.blockedBySubtaskId === removedId) {
      changed = true
      return { ...item, blockedBySubtaskId: parentId, updatedAt: now }
    }
    return item
  })
  return changed ? next : [...subtasks]
}

/**
 * Attach `sourceId` behind the tail of `anchorId`'s chain (`A -> B` + `C` => `A -> B -> C`).
 * Releases any slot held by `sourceId` and moves it into `waiting` status stacked under `anchorId`'s head.
 */
export function attachSubtaskToChain(
  state: OrchestrationBoardState,
  input: {
    sourceId: string
    anchorId: string
    note?: string
    now?: number
  }
): OrchestrationBoardState {
  const now = input.now ?? Date.now()
  if (input.sourceId === input.anchorId) {
    return state
  }
  const source = state.subtasks.find((s) => s.id === input.sourceId)
  const anchor = state.subtasks.find((s) => s.id === input.anchorId)
  if (!source || !anchor || anchor.status === 'done') {
    return state
  }
  if (isDescendantInChain(state.subtasks, source.id, anchor.id)) {
    return state
  }
  const spliced = spliceSubtaskOutOfChain(state.subtasks, source.id, now)
  const tail = findChainTail(spliced, anchor.id)
  if (!tail || tail.id === source.id) {
    return state
  }
  const releasedBigTasks = releaseSubtaskSlotInBigTasks(state.bigTasks, source.id, now)
  const appendedNotes = [source.notes, input.note?.trim()].filter(Boolean).join('\n\n')
  const updatedSubtasks = spliced.map((item) => {
    if (item.id !== source.id) {
      return item
    }
    return {
      ...item,
      bigTaskId: tail.bigTaskId,
      requirementId: tail.requirementId,
      status: 'waiting' as SubtaskStatus,
      slotId: null,
      blockedBySubtaskId: tail.id,
      notes: appendedNotes,
      runs: item.runs.map((r) =>
        r.id === item.activeRunId && !r.endedAt ? { ...r, endedAt: now } : r
      ),
      updatedAt: now
    }
  })
  const normalized = normalizeQueueOrders(
    normalizeQueueOrders(updatedSubtasks, source.bigTaskId),
    tail.bigTaskId
  )
  return {
    ...state,
    bigTasks: releasedBigTasks,
    subtasks: normalized
  }
}

export function relayTargets(subtasks: readonly SubtaskItem[], bigTaskId: string) {
  return subtasks.filter(
    (s) => s.bigTaskId === bigTaskId && s.status === 'running' && !s.externalWaitId && !s.ephemeral
  )
}

function latestRunSessionId(sub: SubtaskItem): string | null {
  const active = sub.runs.find((r) => r.id === sub.activeRunId && r.sessionId)
  return active?.sessionId ?? sub.runs.toReversed().find((r) => r.sessionId)?.sessionId ?? null
}

function resolveRunningHeadForWaitingItem(
  subtasks: readonly SubtaskItem[],
  item: SubtaskItem,
  bigTasks?: readonly BigTaskItem[]
): SubtaskItem | undefined {
  const runningHeads = relayTargets(subtasks, item.bigTaskId).filter((s) => s.id !== item.id)
  if (runningHeads.length === 0) {
    return undefined
  }
  // 1. Exact hot-slot session affinity (e.g. #29 queued behind #40 on the same sessionId).
  const itemSid = latestRunSessionId(item)
  if (itemSid) {
    const sameSession = runningHeads.find((head) => latestRunSessionId(head) === itemSid)
    if (sameSession) {
      return sameSession
    }
  }
  // 2. Unique running head holding a persistent hot slot in this BigTask.
  const bt = bigTasks?.find((b) => b.id === item.bigTaskId)
  if (bt) {
    const persistentIds = new Set(
      bt.slots
        .filter((slot) => slot.kind === 'persistent' && slot.busySubtaskId)
        .map((slot) => slot.busySubtaskId!)
    )
    const persistentHeads = runningHeads.filter((head) => persistentIds.has(head.id))
    if (persistentHeads.length === 1) {
      return persistentHeads[0]
    }
  }
  // 3. Fallback when there is a single unambiguous running head.
  return runningHeads.length === 1 ? runningHeads[0] : undefined
}

// Older FIFO entries have an order but no parent. Never guess between concurrent owners.
export function linkLegacyQueue(
  subtasks: readonly SubtaskItem[],
  bigTasks?: readonly BigTaskItem[]
): SubtaskItem[] | null {
  const waiting = subtasks
    .filter(
      (s) => s.status === 'waiting' && !s.blockedBySubtaskId && !s.externalWaitId && !s.question
    )
    .sort((a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt)
  const links = new Map<string, string>()
  const tails = new Map<string, SubtaskItem | undefined>()
  for (const item of waiting) {
    const head = resolveRunningHeadForWaitingItem(subtasks, item, bigTasks)
    if (!head) {
      continue
    }
    if (!tails.has(head.id)) {
      tails.set(head.id, findChainTail(subtasks, head.id) ?? head)
    }
    const tail = tails.get(head.id)
    if (tail && tail.requirementId === item.requirementId && tail.id !== item.id) {
      links.set(item.id, tail.id)
      tails.set(head.id, findChainTail(subtasks, item.id) ?? item)
    }
  }
  return links.size
    ? subtasks.map((s) => (links.has(s.id) ? { ...s, blockedBySubtaskId: links.get(s.id) } : s))
    : null
}

export function collectSubtaskChainStacks(
  items: readonly SubtaskItem[],
  bigTasks?: readonly BigTaskItem[]
): SubtaskChainStack[] {
  const subtasks = linkLegacyQueue(items, bigTasks) ?? items
  const byId = new Map(subtasks.map((s) => [s.id, s]))
  const stackedIds = new Set<string>()
  const childrenByParent = new Map<string, SubtaskItem[]>()

  for (const sub of subtasks) {
    if (sub.status !== 'waiting' || !sub.blockedBySubtaskId) {
      continue
    }
    const parent = byId.get(sub.blockedBySubtaskId)
    if (!parent || parent.status === 'done' || parent.id === sub.id) {
      continue
    }
    const list = childrenByParent.get(parent.id) ?? []
    list.push(sub)
    childrenByParent.set(parent.id, list)
  }

  const gatherChain = (head: SubtaskItem): SubtaskItem[] => {
    const queued: SubtaskItem[] = []
    const visited = new Set<string>([head.id])
    const walk = (parentId: string) => {
      const kids = (childrenByParent.get(parentId) ?? []).sort(
        (a, b) => a.queueOrder - b.queueOrder || a.createdAt - b.createdAt
      )
      for (const kid of kids) {
        if (visited.has(kid.id)) {
          continue
        }
        visited.add(kid.id)
        stackedIds.add(kid.id)
        queued.push(kid)
        walk(kid.id)
      }
    }
    walk(head.id)
    return queued
  }

  const heads = subtasks.filter((sub) => {
    if (sub.status !== 'waiting') {
      return true
    }
    const parent = sub.blockedBySubtaskId ? byId.get(sub.blockedBySubtaskId) : null
    return !parent || parent.status === 'done' || parent.id === sub.id
  })

  const stacks: SubtaskChainStack[] = []
  for (const head of heads) {
    if (stackedIds.has(head.id)) {
      continue
    }
    const queued = head.status === 'done' ? [] : gatherChain(head)
    stacks.push({ head, queued })
  }
  return stacks
}
