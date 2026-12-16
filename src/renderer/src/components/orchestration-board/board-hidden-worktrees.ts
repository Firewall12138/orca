let hiddenWorktreeIds: ReadonlySet<string> = new Set()
let attachedToMain = false
const listeners = new Set<() => void>()

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((item) => right.has(item))
}

export function publishBoardHiddenWorktreeIds(ids?: readonly string[] | null): void {
  const next = new Set((ids ?? []).filter((id): id is string => Boolean(id)))
  if (sameSet(next, hiddenWorktreeIds)) {
    return
  }
  hiddenWorktreeIds = next
  for (const listener of listeners) {
    listener()
  }
}

function attachBoardHiddenWorktreesToMain(): void {
  if (attachedToMain || typeof window === 'undefined') {
    return
  }
  const api = window.api?.orchestrationBoard
  if (!api) {
    return
  }
  attachedToMain = true
  api.onStateChanged?.((state) => {
    publishBoardHiddenWorktreeIds(state.hiddenWorktreeIds)
  })
  void api
    .getState?.()
    .then((state) => publishBoardHiddenWorktreeIds(state.hiddenWorktreeIds))
    .catch(() => undefined)
}

export function subscribeBoardHiddenWorktreeIds(listener: () => void): () => void {
  attachBoardHiddenWorktreesToMain()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readBoardHiddenWorktreeIds(): ReadonlySet<string> {
  return hiddenWorktreeIds
}

export function withoutBoardHiddenWorktrees<W extends { id: string }>(
  worktrees: W[],
  hiddenIds: ReadonlySet<string>
): W[] {
  if (hiddenIds.size === 0) {
    return worktrees
  }
  const kept = worktrees.filter((worktree) => !hiddenIds.has(worktree.id))
  return kept.length === worktrees.length ? worktrees : kept
}
