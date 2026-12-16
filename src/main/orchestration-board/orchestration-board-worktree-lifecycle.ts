import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  archiveRequirementInState,
  restoreArchiveSnapshot
} from '../../shared/orchestration-board/orchestration-board-archive'
import type {
  RequirementLifecycleActionResult,
  RequirementLifecyclePreflight
} from '../../shared/orchestration-board/orchestration-board-types'
import { orchestrationBoardStore } from './orchestration-board-store'
import { executeMergeRequirementsWorkspace } from './orchestration-board-worktree-merge'
import {
  archiveL2NoteFile,
  parseWorktreeIdParts,
  pathExists,
  probeRequirementWorkspace,
  restoreL2NoteFile
} from './orchestration-board-worktree-probe'

export type RequirementTeardownMode = 'hide_only' | 'archive_teardown' | 'delete_teardown'

async function teardownWorktreeDisk(input: {
  kind: RequirementLifecyclePreflight['workspaceKind']
  worktreePath: string | null
  baseRepoPath: string | null
  branch: string | null
  deleteLocalBranch: boolean
  force: boolean
}): Promise<{ ok: boolean; diskRemoved: boolean; error?: string }> {
  if (!input.worktreePath || !(await pathExists(input.worktreePath))) {
    return { ok: true, diskRemoved: true }
  }
  if (input.kind === 'main_repo' || input.kind === 'unbound') {
    return { ok: true, diskRemoved: false }
  }
  if (input.kind === 'sdd_ws') {
    if (!input.baseRepoPath) {
      return { ok: false, diskRemoved: false, error: '无法定位基座仓，无法执行 sdd-ws down' }
    }
    const script = join(input.baseRepoPath, 'scripts', 'sdd-ws')
    const res = await runProcess({
      program: 'python3',
      args: [script, 'down', basename(input.worktreePath), '--apply'],
      cwd: input.baseRepoPath,
      timeoutMs: 45_000
    })
    if (res.code !== 0) {
      return {
        ok: false,
        diskRemoved: false,
        error: (res.stderr || res.stdout || 'sdd-ws down 执行失败').trim().slice(0, 300)
      }
    }
  } else if (input.kind === 'git_worktree') {
    if (!input.baseRepoPath) {
      return { ok: false, diskRemoved: false, error: '无法定位主 Git 仓库' }
    }
    const args = ['-C', input.baseRepoPath, 'worktree', 'remove']
    if (input.force) {
      args.push('--force')
    }
    args.push(input.worktreePath)
    const res = await runProcess({ program: 'git', args, timeoutMs: 30_000 })
    if (res.code !== 0) {
      return {
        ok: false,
        diskRemoved: false,
        error: (res.stderr || res.stdout || 'git worktree remove 失败').trim().slice(0, 300)
      }
    }
    await runProcess({
      program: 'git',
      args: ['-C', input.baseRepoPath, 'worktree', 'prune'],
      timeoutMs: 10_000
    }).catch(() => undefined)
  }

  if (
    input.deleteLocalBranch &&
    input.baseRepoPath &&
    input.branch &&
    input.branch !== 'HEAD' &&
    input.branch !== 'main' &&
    input.branch !== 'master'
  ) {
    await runProcess({
      program: 'git',
      args: ['-C', input.baseRepoPath, 'branch', input.force ? '-D' : '-d', input.branch],
      timeoutMs: 10_000
    }).catch(() => undefined)
  }
  return { ok: true, diskRemoved: true }
}

export async function inspectRequirementLifecycle(
  requirementId: string
): Promise<RequirementLifecyclePreflight | null> {
  const state = await orchestrationBoardStore.getState()
  const req = state.requirements.find((item) => item.id === requirementId)
  if (!req) {
    return null
  }
  const probed = await probeRequirementWorkspace(state, req)
  return probed.preflight
}

export async function archiveOrDeleteRequirement(input: {
  requirementId: string
  mode: RequirementTeardownMode
  summary?: string
  closeMemory?: boolean
  deleteLocalBranch?: boolean
  force?: boolean
}): Promise<RequirementLifecycleActionResult> {
  const state = await orchestrationBoardStore.getState()
  const req = state.requirements.find((item) => item.id === input.requirementId)
  if (!req) {
    return { ok: false, message: '未找到目标需求', error: 'requirement_not_found' }
  }
  const probed = await probeRequirementWorkspace(state, req)
  const pf = probed.preflight
  const shouldRemoveDisk = input.mode !== 'hide_only' && pf.canRemoveDisk

  if (shouldRemoveDisk && pf.runningSubtasks.length > 0) {
    return {
      ok: false,
      message: `存在 ${pf.runningSubtasks.length} 个进行中任务，请先停止或完成`,
      error: 'running_subtasks_present'
    }
  }

  let diskRemoved = pf.workspaceKind === 'missing'
  if (shouldRemoveDisk) {
    const torn = await teardownWorktreeDisk({
      kind: pf.workspaceKind,
      worktreePath: pf.worktreePath,
      baseRepoPath: pf.baseRepoPath,
      branch: pf.branch,
      deleteLocalBranch: input.mode === 'delete_teardown' && Boolean(input.deleteLocalBranch),
      force: Boolean(input.force)
    })
    if (!torn.ok) {
      return { ok: false, message: torn.error || '工作区拆卸失败', error: torn.error }
    }
    diskRemoved = torn.diskRemoved
  }

  if (input.closeMemory !== false && diskRemoved && probed.l2NoteTitle) {
    await archiveL2NoteFile(state.memory.basicMemoryRoot, probed.l2NoteTitle, input.summary).catch(
      () => undefined
    )
  }

  const reason =
    input.summary?.trim() ||
    (input.mode === 'hide_only' || !pf.canRemoveDisk
      ? '已从看板归档隐藏（本地目录保留）'
      : input.mode === 'delete_teardown'
        ? '已彻底拆卸工作区并移出看板'
        : '已归档结项并安全拆卸工作区（Git 分支保留，可一键重开）')

  const next = await orchestrationBoardStore.mutate((prev) =>
    archiveRequirementInState(prev, {
      requirementId: req.id,
      reason,
      workspaceMeta: {
        workspaceKind: pf.workspaceKind,
        baseRepoPath: pf.baseRepoPath,
        worktreePath: pf.worktreePath,
        branch: pf.branch,
        sddManifestJson: probed.sddManifestJson,
        l2NoteTitle: probed.l2NoteTitle,
        diskRemoved
      },
      hideWorktreeId: !diskRemoved || input.mode !== 'delete_teardown',
      keepArchiveEntry: input.mode !== 'delete_teardown'
    })
  )

  return {
    ok: true,
    state: next,
    message: reason,
    removedWorktreeId: diskRemoved ? req.worktreeId : null,
    repoIdToRefresh: probed.repoId
  }
}

export async function reopenArchivedRequirement(
  archiveId: string
): Promise<RequirementLifecycleActionResult> {
  const state = await orchestrationBoardStore.getState()
  const entry = state.archive.find(
    (item) => item.id === archiveId && item.kind === 'archived_requirement'
  )
  const snap = entry?.snapshot.requirementArchive
  if (!entry || !snap) {
    return { ok: false, message: '未找到可重开的工作区快照', error: 'archive_not_found' }
  }

  const needRecreate = Boolean(snap.worktreePath && !(await pathExists(snap.worktreePath)))
  if (
    needRecreate &&
    snap.workspaceKind === 'sdd_ws' &&
    snap.baseRepoPath &&
    snap.sddManifestJson
  ) {
    const tmpFile = join(tmpdir(), `orca-sdd-reopen-${Date.now()}.json`)
    await writeFile(tmpFile, snap.sddManifestJson, 'utf8')
    try {
      const script = join(snap.baseRepoPath, 'scripts', 'sdd-ws')
      const res = await runProcess({
        program: 'python3',
        args: [script, 'up', tmpFile],
        cwd: snap.baseRepoPath,
        timeoutMs: 60_000
      })
      if (res.code !== 0) {
        return {
          ok: false,
          message: `sdd-ws up 恢复工作区失败：${(res.stderr || res.stdout).trim().slice(0, 260)}`,
          error: 'sdd_ws_up_failed'
        }
      }
    } finally {
      await rm(tmpFile, { force: true }).catch(() => undefined)
    }
  } else if (
    needRecreate &&
    snap.workspaceKind === 'git_worktree' &&
    snap.baseRepoPath &&
    snap.worktreePath &&
    snap.branch
  ) {
    const res = await runProcess({
      program: 'git',
      args: ['-C', snap.baseRepoPath, 'worktree', 'add', snap.worktreePath, snap.branch],
      timeoutMs: 30_000
    })
    if (res.code !== 0) {
      return {
        ok: false,
        message: `git worktree add 恢复失败：${(res.stderr || res.stdout).trim().slice(0, 260)}`,
        error: 'git_worktree_add_failed'
      }
    }
  }

  if (snap.l2NoteTitle) {
    await restoreL2NoteFile(state.memory.basicMemoryRoot, snap.l2NoteTitle).catch(() => undefined)
  }

  const next = await orchestrationBoardStore.mutate((prev) =>
    restoreArchiveSnapshot(prev, archiveId)
  )
  const { repoId } = parseWorktreeIdParts(snap.requirement.worktreeId)
  return {
    ok: true,
    state: next,
    message: needRecreate
      ? `已重建工作区并恢复「${snap.requirement.name}」`
      : `已从归档恢复「${snap.requirement.name}」`,
    repoIdToRefresh: repoId
  }
}

export function mergeRequirementsWorkspace(input: {
  sourceRequirementId: string
  targetRequirementId: string
  teardownSource?: boolean
}): Promise<RequirementLifecycleActionResult> {
  return executeMergeRequirementsWorkspace(input, teardownWorktreeDisk)
}
