import type { OrchestrationBoardState, SubtaskItem } from './orchestration-board-types'
import { mergeSubtasksWithArchive } from './orchestration-board-mutations'
import {
  buildSessionOwnerMap,
  latestSessionIdentity
} from './orchestration-session-owner-resolution'

function latestRunSessionId(sub: SubtaskItem): string | null {
  const active = sub.runs.find((r) => r.id === sub.activeRunId && r.sessionId)
  return active?.sessionId ?? sub.runs.toReversed().find((r) => r.sessionId)?.sessionId ?? null
}

/**
 * Enforces the 1-session : 1-subtask invariant on legacy board states where multiple subtasks
 * shared a persistent hot-slot sessionId. Merges duplicate sibling cards into the authoritative
 * owner with full archive snapshots, and clears stale sessionId pointers on idle slots.
 */
export function healSharedSessionSubtasks(
  state: OrchestrationBoardState,
  now: number
): { state: OrchestrationBoardState; mergedSessionIds: string[] } {
  const bySession = new Map<string, SubtaskItem[]>()
  for (const sub of state.subtasks) {
    const sid = latestRunSessionId(sub) ?? latestSessionIdentity(sub, state.bigTasks).sessionId
    if (!sid) {
      continue
    }
    const list = bySession.get(sid) ?? []
    list.push(sub)
    bySession.set(sid, list)
  }

  let current = state
  const mergedSessionIds: string[] = []
  const ownerMap = buildSessionOwnerMap(current)

  for (const [sessionId, group] of bySession.entries()) {
    if (group.length <= 1) {
      continue
    }
    const ownerId =
      ownerMap.get(sessionId) ??
      [...group].sort((a, b) => b.updatedAt - a.updatedAt || b.seq - a.seq)[0]!.id
    const siblings = group
      .filter((sub) => sub.id !== ownerId)
      .sort((a, b) => a.updatedAt - b.updatedAt || a.seq - b.seq)
    for (const sibling of siblings) {
      if (
        !current.subtasks.some((s) => s.id === sibling.id) ||
        !current.subtasks.some((s) => s.id === ownerId)
      ) {
        continue
      }
      current = mergeSubtasksWithArchive(current, {
        sourceId: sibling.id,
        targetId: ownerId,
        reason: `自动合流共用同一底层会话 (${sessionId.slice(0, 8)}) 的历史任务卡`,
        now
      })
    }
    mergedSessionIds.push(sessionId)
  }

  // Clear dangling session pointers on idle slots so slots remain pure concurrency lanes.
  let clearedIdleSlot = false
  const cleanedBigTasks = current.bigTasks.map((bt) => {
    const hasDangling = bt.slots.some(
      (slot) => !slot.busySubtaskId && (slot.sessionId !== null || slot.tabId !== null)
    )
    if (!hasDangling) {
      return bt
    }
    clearedIdleSlot = true
    return {
      ...bt,
      slots: bt.slots.map((slot) =>
        !slot.busySubtaskId && (slot.sessionId !== null || slot.tabId !== null)
          ? { ...slot, sessionId: null, tabId: null }
          : slot
      )
    }
  })
  if (clearedIdleSlot) {
    current = { ...current, bigTasks: cleanedBigTasks }
  }

  return { state: current, mergedSessionIds }
}
