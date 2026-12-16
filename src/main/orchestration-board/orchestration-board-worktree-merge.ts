import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { mergeRequirementCardsInState } from '../../shared/orchestration-board/orchestration-board-archive'
import type {
  RequirementLifecycleActionResult,
  RequirementLifecyclePreflight
} from '../../shared/orchestration-board/orchestration-board-types'
import { orchestrationBoardStore } from './orchestration-board-store'
import {
  archiveL2NoteFile,
  pathExists,
  probeRequirementWorkspace
} from './orchestration-board-worktree-probe'

export type DiskTeardownFn = (input: {
  kind: RequirementLifecyclePreflight['workspaceKind']
  worktreePath: string | null
  baseRepoPath: string | null
  branch: string | null
  deleteLocalBranch: boolean
  force: boolean
}) => Promise<{ ok: boolean; diskRemoved: boolean; error?: string }>

export async function executeMergeRequirementsWorkspace(
  input: {
    sourceRequirementId: string
    targetRequirementId: string
    teardownSource?: boolean
  },
  teardownDisk: DiskTeardownFn
): Promise<RequirementLifecycleActionResult> {
  const state = await orchestrationBoardStore.getState()
  const source = state.requirements.find((r) => r.id === input.sourceRequirementId)
  const target = state.requirements.find((r) => r.id === input.targetRequirementId)
  if (!source || !target || source.id === target.id) {
    return { ok: false, message: '请选择两个不同的需求工作区进行合并', error: 'invalid_merge' }
  }
  const srcProbe = await probeRequirementWorkspace(state, source)
  const dstProbe = await probeRequirementWorkspace(state, target)
  const srcPath = srcProbe.preflight.worktreePath
  const dstPath = dstProbe.preflight.worktreePath
  const refused = (message: string): RequirementLifecycleActionResult => ({
    ok: false,
    message,
    error: 'merge_not_verified'
  })
  if (
    srcProbe.preflight.runningSubtasks.length ||
    (input.teardownSource && srcProbe.preflight.blockers.length)
  ) {
    return refused('源工作区仍有运行中的任务或未解决的阻塞项，未合并')
  }
  try {
    if (srcProbe.preflight.workspaceKind === 'sdd_ws') {
      if (
        !srcPath ||
        !dstPath ||
        !(await pathExists(dstPath)) ||
        dstProbe.preflight.workspaceKind !== 'sdd_ws' ||
        !srcProbe.sddManifestJson ||
        !dstProbe.preflight.baseRepoPath
      ) {
        return refused('未确认目标 SDD 工作区或源清单，已保留源工作区')
      }
      const srcMeta = join(srcPath, '.sdd-workspace')
      const entries = (await readdir(srcMeta)).filter(
        (name) => name !== 'manifest.json' && !name.startsWith('.')
      )
      if (entries.length > 0) {
        const dstReports = join(
          dstPath,
          'specs',
          basename(dstPath),
          `merged-${basename(srcPath)}-${Date.now()}`
        )
        await mkdir(dstReports, { recursive: true })
        for (const name of entries) {
          await cp(join(srcMeta, name), join(dstReports, name), {
            recursive: true,
            force: false,
            errorOnExist: true
          })
        }
      }
      const dstManifestPath = join(dstPath, 'specs', basename(dstPath), 'workspace.json')
      if (!(await pathExists(dstManifestPath))) {
        return refused('目标工作区缺少清单，未拆卸源工作区')
      }
      const srcMf = JSON.parse(srcProbe.sddManifestJson) as { repos?: { path: string }[] }
      const dstMf = JSON.parse(await readFile(dstManifestPath, 'utf8')) as {
        repos?: { path: string }[]
      }
      if (!Array.isArray(srcMf.repos) || !Array.isArray(dstMf.repos)) {
        return refused('工作区子仓清单不完整，未拆卸源工作区')
      }
      const dstRepos = dstMf.repos
      for (const repo of srcMf.repos) {
        if (!dstRepos.some((item) => item.path === repo.path)) {
          dstRepos.push(repo)
        }
      }
      dstMf.repos = dstRepos
      await writeFile(dstManifestPath, `${JSON.stringify(dstMf, null, 2)}\n`, 'utf8')
      const started = await runProcess({
        program: 'python3',
        args: [join(dstProbe.preflight.baseRepoPath, 'scripts', 'sdd-ws'), 'up', dstManifestPath],
        cwd: dstProbe.preflight.baseRepoPath,
        timeoutMs: 45_000
      })
      if (started.code !== 0) {
        return refused('目标工作区初始化失败，请核对目标清单；源工作区已保留')
      }
    }
  } catch {
    return refused('工作区资料迁移失败，请核对目标目录；源工作区已保留')
  }

  let diskRemoved = srcProbe.preflight.workspaceKind === 'missing'
  if (input.teardownSource && srcProbe.preflight.canRemoveDisk) {
    const latest = await orchestrationBoardStore.getState()
    const recheck = await probeRequirementWorkspace(latest, source)
    if (
      latest.revision !== state.revision ||
      recheck.preflight.blockers.length ||
      recheck.preflight.worktreePath !== srcPath ||
      recheck.preflight.branch !== srcProbe.preflight.branch ||
      !recheck.preflight.canRemoveDisk
    ) {
      return refused('合并期间工作区或看板已发生变化，未拆卸源工作区')
    }
    const torn = await teardownDisk({
      kind: srcProbe.preflight.workspaceKind,
      worktreePath: srcProbe.preflight.worktreePath,
      baseRepoPath: srcProbe.preflight.baseRepoPath,
      branch: srcProbe.preflight.branch,
      deleteLocalBranch: false,
      force: false
    })
    if (!torn.ok) {
      return { ok: false, message: torn.error || '拆卸源工作区失败', error: torn.error }
    }
    diskRemoved = torn.diskRemoved
  }

  if (diskRemoved && srcProbe.l2NoteTitle) {
    await archiveL2NoteFile(
      state.memory.basicMemoryRoot,
      srcProbe.l2NoteTitle,
      `已合并至需求「${target.name}」`
    ).catch(() => undefined)
  }

  const next = await orchestrationBoardStore.mutate((prev) =>
    mergeRequirementCardsInState(prev, {
      sourceRequirementId: source.id,
      targetRequirementId: target.id,
      reason: `已合并至需求「${target.name}」${diskRemoved ? '并卸载原工作区' : ''}`,
      workspaceMeta: {
        workspaceKind: srcProbe.preflight.workspaceKind,
        baseRepoPath: srcProbe.preflight.baseRepoPath,
        worktreePath: srcProbe.preflight.worktreePath,
        branch: srcProbe.preflight.branch,
        sddManifestJson: srcProbe.sddManifestJson,
        l2NoteTitle: srcProbe.l2NoteTitle,
        diskRemoved
      }
    })
  )

  return {
    ok: true,
    state: next,
    message: `已将「${source.name}」合并至「${target.name}」`,
    removedWorktreeId: diskRemoved ? source.worktreeId : null,
    repoIdToRefresh: srcProbe.repoId ?? dstProbe.repoId
  }
}
