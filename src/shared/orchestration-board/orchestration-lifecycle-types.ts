import type {
  BigTaskItem,
  ExternalWaitItem,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  StagingCard,
  SubtaskItem
} from './orchestration-board-types'

export type RequirementWorkspaceKind =
  | 'sdd_ws'
  | 'git_worktree'
  | 'main_repo'
  | 'missing'
  | 'unbound'

export type RequirementArchiveSnapshot = {
  requirement: RequirementItem
  bigTasks: BigTaskItem[]
  subtasks: SubtaskItem[]
  externalWaits: ExternalWaitItem[]
  workspaceKind: RequirementWorkspaceKind
  baseRepoPath: string | null
  worktreePath: string | null
  branch: string | null
  sddManifestJson?: string | null
  l2NoteTitle?: string | null
  diskRemoved: boolean
}

export type RequirementLifecyclePreflight = {
  requirementId: string
  requirementName: string
  workspaceKind: RequirementWorkspaceKind
  worktreeId: string | null
  worktreePath: string | null
  baseRepoPath: string | null
  branch: string | null
  canRemoveDisk: boolean
  canDeleteLocalBranch: boolean
  runningSubtasks: { id: string; seq: number; title: string }[]
  blockers: string[]
  warnings: string[]
  untrackedMetaFiles: string[]
  l2NotePath: string | null
  sddRepoCount: number
}

export type RequirementLifecycleActionResult = {
  ok: boolean
  state?: OrchestrationBoardState
  message: string
  error?: string
  removedWorktreeId?: string | null
  repoIdToRefresh?: string | null
}

export type ArchiveEntryKind =
  | 'merged_big_task'
  | 'merged_subtask'
  | 'absorbed_subtask'
  | 'deleted_subtask'
  | 'deleted_staging'
  | 'archived_requirement'

export type ArchiveSnapshotEntry = {
  id: string
  kind: ArchiveEntryKind
  title: string
  reason: string
  targetId: string | null
  targetLabel: string | null
  archivedAt: number
  snapshot: {
    bigTask?: BigTaskItem
    subtasks?: SubtaskItem[]
    subtask?: SubtaskItem
    stagingCard?: StagingCard
    requirementArchive?: RequirementArchiveSnapshot
    attachments?: RichAttachment[]
  }
}
