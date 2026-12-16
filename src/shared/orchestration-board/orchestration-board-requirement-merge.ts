import type {
  ArchiveSnapshotEntry,
  OrchestrationBoardState,
  RequirementArchiveSnapshot
} from './orchestration-board-types'

function cloneSnapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function mergeRequirementCardsInState(
  state: OrchestrationBoardState,
  input: {
    sourceRequirementId: string
    targetRequirementId: string
    reason: string
    workspaceMeta: Omit<
      RequirementArchiveSnapshot,
      'requirement' | 'bigTasks' | 'subtasks' | 'externalWaits'
    >
    now?: number
  }
): OrchestrationBoardState {
  if (input.sourceRequirementId === input.targetRequirementId) {
    return state
  }
  const source = state.requirements.find((item) => item.id === input.sourceRequirementId)
  const target = state.requirements.find((item) => item.id === input.targetRequirementId)
  if (!source || !target) {
    return state
  }
  const now = input.now ?? Date.now()
  const sourceBts = state.bigTasks.filter((bt) => bt.requirementId === source.id)
  const sourceSubs = state.subtasks.filter((sub) => sub.requirementId === source.id)
  const sourceWaits = state.externalWaits.filter((wait) => wait.requirementId === source.id)
  const targetBts = state.bigTasks
    .filter((bt) => bt.requirementId === target.id)
    .sort((a, b) => a.order - b.order)
  const targetDefaultBt = targetBts[0]
  const nonEmptySourceBts = sourceBts.filter((bt) =>
    sourceSubs.some((sub) => sub.bigTaskId === bt.id)
  )
  const normalizeTitle = (title: string) => title.trim().toLowerCase()
  const targetBtByNormTitle = new Map(targetBts.map((bt) => [normalizeTitle(bt.title), bt]))
  const btRemap = new Map<string, string>()
  const keepSourceBtIds = new Set<string>()
  for (const bt of nonEmptySourceBts) {
    const matchedTarget = targetBtByNormTitle.get(normalizeTitle(bt.title))
    if (matchedTarget) {
      btRemap.set(bt.id, matchedTarget.id)
    } else {
      keepSourceBtIds.add(bt.id)
    }
  }
  const dropTargetPlaceholderId =
    keepSourceBtIds.size > 0 &&
    !Array.from(btRemap.values()).includes(targetDefaultBt?.id ?? '') &&
    targetBts.length === 1 &&
    targetDefaultBt?.title === '主链路开发' &&
    !state.subtasks.some((sub) => sub.bigTaskId === targetDefaultBt.id) &&
    targetDefaultBt.slots.every((slot) => !slot.sessionId && !slot.busySubtaskId)
      ? targetDefaultBt.id
      : null

  let nextOrder = targetBts.filter((bt) => bt.id !== dropTargetPlaceholderId).length
  const migratedBigTasks = state.bigTasks
    .filter(
      (bt) =>
        bt.id !== dropTargetPlaceholderId &&
        (bt.requirementId !== source.id || keepSourceBtIds.has(bt.id))
    )
    .map((bt) =>
      bt.requirementId === source.id
        ? {
            ...bt,
            requirementId: target.id,
            slots: bt.slots.map((slot) => ({
              ...slot,
              busySubtaskId: null,
              sessionId: null,
              tabId: null
            })),
            order: nextOrder++,
            updatedAt: now
          }
        : bt
    )
  const migratedSubtasks = state.subtasks.map((sub) => {
    if (sub.requirementId !== source.id) {
      return sub
    }
    const remapped = btRemap.get(sub.bigTaskId)
    const bigTaskId = remapped
      ? remapped
      : keepSourceBtIds.has(sub.bigTaskId)
        ? sub.bigTaskId
        : (targetDefaultBt?.id ?? sub.bigTaskId)
    return {
      ...sub,
      requirementId: target.id,
      bigTaskId,
      status: sub.status === 'running' ? ('waiting' as const) : sub.status,
      slotId: null,
      // Live bindings belong to the old checkout; the archive keeps the full originals.
      activeRunId: null,
      runs: sub.runs.map((run) => ({
        ...run,
        sessionId: null,
        tabId: null,
        endedAt: run.endedAt ?? now,
        awaitingDispatch: false
      })),
      updatedAt: now
    }
  })
  const migratedWaits = state.externalWaits.map((wait) =>
    wait.requirementId === source.id ? { ...wait, requirementId: target.id } : wait
  )
  const migratedStaging = state.stagingCards.map((card) =>
    card.requirementId === source.id ? { ...card, requirementId: target.id } : card
  )
  const hiddenSet = new Set(state.hiddenWorktreeIds ?? [])
  if (source.worktreeId) {
    hiddenSet.add(source.worktreeId)
  }
  const archiveEntry: ArchiveSnapshotEntry = {
    id: `arc-req-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    kind: 'archived_requirement',
    title: source.name,
    reason: input.reason,
    targetId: target.id,
    targetLabel: target.name,
    archivedAt: now,
    snapshot: {
      requirementArchive: {
        requirement: cloneSnapshot(source),
        bigTasks: cloneSnapshot(sourceBts),
        subtasks: cloneSnapshot(sourceSubs),
        externalWaits: cloneSnapshot(sourceWaits),
        ...input.workspaceMeta
      }
    }
  }
  return {
    ...state,
    activeRequirementId:
      state.activeRequirementId === source.id ? target.id : state.activeRequirementId,
    requirements: state.requirements
      .filter((item) => item.id !== source.id)
      .map((item) => (item.id === target.id ? { ...item, lastActiveAt: now } : item)),
    bigTasks: migratedBigTasks,
    subtasks: migratedSubtasks,
    externalWaits: migratedWaits,
    stagingCards: migratedStaging,
    hiddenWorktreeIds: [...hiddenSet],
    archive: [archiveEntry, ...state.archive]
  }
}

/** One-time self-heal for legacy merged BigTasks that carried a truncated `· 主链路开` title and foreign slot session. */
export function healLegacyMergedBigTasks(
  state: OrchestrationBoardState,
  now = Date.now()
): OrchestrationBoardState {
  const legacyBts = state.bigTasks.filter((bt) => /\s·\s主链路开(?:发)?$/.test(bt.title))
  if (legacyBts.length === 0) {
    return state
  }
  const legacyRemap = new Map<string, string>()
  const dropIds = new Set<string>()
  for (const legacy of legacyBts) {
    const siblingDefault = state.bigTasks.find(
      (bt) =>
        bt.requirementId === legacy.requirementId &&
        bt.id !== legacy.id &&
        bt.title === '主链路开发'
    )
    if (siblingDefault) {
      legacyRemap.set(legacy.id, siblingDefault.id)
      dropIds.add(legacy.id)
    }
  }
  if (dropIds.size === 0) {
    return state
  }
  return {
    ...state,
    bigTasks: state.bigTasks.filter((bt) => !dropIds.has(bt.id)),
    subtasks: state.subtasks.map((sub) => {
      const mapped = legacyRemap.get(sub.bigTaskId)
      return mapped ? { ...sub, bigTaskId: mapped, slotId: null, updatedAt: now } : sub
    })
  }
}
