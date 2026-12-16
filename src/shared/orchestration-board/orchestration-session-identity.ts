import {
  chatPaneKeySessionId,
  structuredAgentSessionTabId
} from '../agent-session/view/chat-pane-address'
import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import type {
  EngineSelection,
  OrchestrationBoardState,
  SubtaskItem
} from './orchestration-board-types'

export type LiveSessionProjectionCard = {
  paneKey: string
  tabId: string
  worktreeId: string
  dotState: 'working' | 'blocked' | 'waiting' | 'done' | 'idle'
  bucket: string
  finishedAt: number | null
  askSummary?: string
  agentType?: string
  model?: string
  lastAgentMessage?: string
  verdict?: string
}

const LEGACY_AGENT_SESSION_PREFIX = 'agent-session:'
const STRUCTURED_TAB_PREFIX = structuredAgentSessionTabId('')

export function extractSessionIdFromCard(
  card: Pick<LiveSessionProjectionCard, 'paneKey' | 'tabId'>
): string | null {
  const fromPaneKey = chatPaneKeySessionId(card.paneKey)
  if (fromPaneKey) {
    return fromPaneKey
  }
  if (card.tabId.startsWith(STRUCTURED_TAB_PREFIX)) {
    return card.tabId.slice(STRUCTURED_TAB_PREFIX.length) || null
  }
  if (card.tabId.startsWith(LEGACY_AGENT_SESSION_PREFIX)) {
    return card.tabId.slice(LEGACY_AGENT_SESSION_PREFIX.length) || null
  }
  return null
}

export function collectBoundSessionIdentities(state: OrchestrationBoardState): {
  sessionIds: Set<string>
  tabIds: Set<string>
} {
  const sessionIds = new Set<string>()
  const tabIds = new Set<string>()
  for (const bt of state.bigTasks) {
    for (const slot of bt.slots) {
      if (slot.sessionId) {
        sessionIds.add(slot.sessionId)
      }
      if (slot.tabId) {
        tabIds.add(slot.tabId)
      }
    }
  }
  for (const sub of state.subtasks) {
    for (const run of sub.runs) {
      if (run.sessionId) {
        sessionIds.add(run.sessionId)
      }
      if (run.tabId) {
        tabIds.add(run.tabId)
      }
    }
  }
  return { sessionIds, tabIds }
}

export function isDashboardCardBoundToBoard(
  state: OrchestrationBoardState,
  card: Pick<LiveSessionProjectionCard, 'paneKey' | 'tabId'>
): boolean {
  const { sessionIds, tabIds } = collectBoundSessionIdentities(state)
  if (tabIds.has(card.tabId)) {
    return true
  }
  const sessionId = extractSessionIdFromCard(card)
  return sessionId !== null && sessionIds.has(sessionId)
}

export function matchLiveCardForSession<
  T extends Pick<LiveSessionProjectionCard, 'paneKey' | 'tabId' | 'worktreeId'>
>(
  cards: readonly T[],
  lookup: { sessionId: string | null; tabId: string | null; worktreeId?: string | null }
): T | null {
  const inScope = (card: T) => !lookup.worktreeId || card.worktreeId === lookup.worktreeId
  if (lookup.sessionId) {
    const bySession = cards.find(
      (card) => inScope(card) && extractSessionIdFromCard(card) === lookup.sessionId
    )
    if (bySession) {
      return bySession
    }
  }
  if (lookup.tabId) {
    const byTab = cards.find(
      (card) =>
        inScope(card) &&
        card.tabId === lookup.tabId &&
        (!lookup.sessionId || !extractSessionIdFromCard(card))
    )
    if (byTab) {
      return byTab
    }
  }
  return null
}

export function repairSessionTab(
  state: OrchestrationBoardState,
  sub: SubtaskItem,
  tabId: string | null
): OrchestrationBoardState {
  const runId = sub.activeRunId ?? sub.runs.at(-1)?.id
  return {
    ...state,
    bigTasks: state.bigTasks.map((bt) =>
      bt.id !== sub.bigTaskId
        ? bt
        : {
            ...bt,
            slots: bt.slots.map((slot) =>
              slot.id !== sub.slotId
                ? slot
                : {
                    ...slot,
                    tabId,
                    ...(tabId === null ? { sessionId: null } : {})
                  }
            )
          }
    ),
    // A closed tab doesn't invalidate the historical run identity.
    subtasks: !tabId
      ? state.subtasks
      : state.subtasks.map((item) =>
          item.id !== sub.id
            ? item
            : {
                ...item,
                runs: item.runs.map((run) => (run.id === runId ? { ...run, tabId } : run))
              }
        )
  }
}

function resolveSyncedEngine(
  state: OrchestrationBoardState,
  current: EngineSelection,
  card: Pick<LiveSessionProjectionCard, 'agentType' | 'model'>
): EngineSelection | null {
  const rawAgent = card.agentType?.trim().toLowerCase()
  const nextAgent = rawAgent && isTuiAgent(rawAgent) ? rawAgent : current.agent
  const rawModel = card.model?.trim()
  const agentChanged = nextAgent !== current.agent
  const nextModel = rawModel || (agentChanged ? '' : current.model)
  if (!agentChanged && nextModel === current.model) {
    return null
  }
  let nextEffort = current.effort
  let nextContextSize = current.contextSize
  if (agentChanged || nextModel !== current.model) {
    const catAgent = state.agentCatalog.find((item) => item.id === nextAgent)
    const catModel =
      catAgent?.models.find((m) => m.id === nextModel) ??
      catAgent?.models.find((m) => nextModel && m.id.endsWith(`/${nextModel}`))
    if (catModel) {
      nextEffort =
        !agentChanged && catModel.efforts.includes(current.effort)
          ? current.effort
          : catModel.defaultEffort
      nextContextSize =
        catModel.defaultContextSize ?? (agentChanged ? undefined : current.contextSize)
    } else if (agentChanged) {
      nextEffort = ''
      nextContextSize = undefined
    }
  }
  return {
    agent: nextAgent,
    model: nextModel,
    effort: nextEffort,
    ...(nextContextSize ? { contextSize: nextContextSize } : {})
  }
}

/** Sync live provider/model switches performed inside a native chat back to the owning subtask, run, and hot slot. */
export function syncSubtaskEngineFromLiveCard(
  state: OrchestrationBoardState,
  sub: SubtaskItem,
  card: Pick<LiveSessionProjectionCard, 'agentType' | 'model'>,
  now: number
): OrchestrationBoardState {
  const nextEngine = resolveSyncedEngine(state, sub.engine, card)
  const bt = state.bigTasks.find((item) => item.id === sub.bigTaskId)
  const boundSlot = sub.slotId ? (bt?.slots.find((s) => s.id === sub.slotId) ?? null) : null
  const slotNeedsSync = Boolean(
    boundSlot &&
    nextEngine &&
    (boundSlot.engine.agent !== nextEngine.agent || boundSlot.engine.model !== nextEngine.model)
  )
  if (!nextEngine && !slotNeedsSync) {
    return state
  }
  const effectiveEngine = nextEngine ?? sub.engine
  const nextBigTasks = slotNeedsSync
    ? state.bigTasks.map((item) =>
        item.id !== sub.bigTaskId
          ? item
          : {
              ...item,
              updatedAt: now,
              slots: item.slots.map((slot) =>
                boundSlot && slot.id === boundSlot.id
                  ? { ...slot, engine: effectiveEngine, lastUsedAt: now }
                  : slot
              )
            }
      )
    : state.bigTasks
  const nextSubtasks = state.subtasks.map((item) => {
    if (item.id !== sub.id) {
      return item
    }
    return {
      ...item,
      engine: effectiveEngine,
      runs: item.runs.map((run) =>
        run.id === item.activeRunId ? { ...run, engine: effectiveEngine } : run
      ),
      updatedAt: now
    }
  })
  return { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks }
}
