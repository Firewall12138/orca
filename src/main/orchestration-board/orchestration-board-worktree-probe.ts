import { access, lstat, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  OrchestrationBoardState,
  RequirementItem,
  RequirementLifecyclePreflight,
  RequirementWorkspaceKind
} from '../../shared/orchestration-board/orchestration-board-types'

export type ProbedRequirementWorkspace = {
  preflight: RequirementLifecyclePreflight
  sddManifestJson: string | null
  l2NoteTitle: string | null
  repoId: string | null
}

export function expandHomeDir(inputPath: string): string {
  if (inputPath === '~') {
    return homedir()
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return join(homedir(), inputPath.slice(2))
  }
  return inputPath
}

export function parseWorktreeIdParts(worktreeId: string | null): {
  repoId: string | null
  path: string | null
} {
  if (!worktreeId) {
    return { repoId: null, path: null }
  }
  const sep = worktreeId.indexOf('::')
  if (sep === -1) {
    return { repoId: null, path: null }
  }
  const repoId = sep > 0 ? worktreeId.slice(0, sep) : null
  const rest = worktreeId.slice(sep + 2).trim()
  const path = rest.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rest) ? rest : null
  return { repoId, path }
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

function sanitizeNoteSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export async function resolveBaseRepoPath(worktreePath: string): Promise<string | null> {
  const res = await runProcess({
    program: 'git',
    args: ['-C', worktreePath, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
    timeoutMs: 6000
  }).catch(() => null)
  if (!res || res.code !== 0 || !res.stdout.trim()) {
    return null
  }
  const commonDir = resolve(res.stdout.trim())
  return basename(commonDir) === '.git' ? dirname(commonDir) : commonDir
}

async function listUntrackedSddMetaFiles(wsPath: string): Promise<string[]> {
  const metaDir = join(wsPath, '.sdd-workspace')
  if (!(await pathExists(metaDir))) {
    return []
  }
  try {
    const entries = await readdir(metaDir)
    return entries.filter((name) => name !== 'manifest.json' && !name.startsWith('.'))
  } catch {
    return []
  }
}

async function resolveL2NotePath(
  basicMemoryRoot: string,
  repoName: string | null,
  branch: string | null
): Promise<{ path: string | null; title: string | null }> {
  if (!repoName || !branch) {
    return { path: null, title: null }
  }
  const title = `活跃需求-${sanitizeNoteSegment(repoName)}-${sanitizeNoteSegment(branch)}`
  const candidate = join(
    expandHomeDir(basicMemoryRoot || '~/basic-memory'),
    'worktrees',
    `${title}.md`
  )
  return (await pathExists(candidate)) ? { path: candidate, title } : { path: null, title }
}

export async function archiveL2NoteFile(
  basicMemoryRoot: string,
  noteTitle: string | null,
  summary?: string
): Promise<boolean> {
  if (!noteTitle) {
    return false
  }
  const root = expandHomeDir(basicMemoryRoot || '~/basic-memory')
  const src = join(root, 'worktrees', `${noteTitle}.md`)
  if (!(await pathExists(src))) {
    return false
  }
  const dstDir = join(root, 'archive', 'worktrees')
  const dst = join(dstDir, `${noteTitle}.md`)
  await mkdir(dstDir, { recursive: true })
  let content = await readFile(src, 'utf8')
  content = content.replace(/^status:\s*["']?active["']?\s*$/m, 'status: "archived"')
  if (summary?.trim()) {
    content = `${content.trimEnd()}\n\n- [archived] ${summary.trim()}\n`
  }
  await writeFile(src, content, 'utf8')
  await rename(src, dst)
  return true
}

export async function restoreL2NoteFile(
  basicMemoryRoot: string,
  noteTitle: string | null
): Promise<boolean> {
  if (!noteTitle) {
    return false
  }
  const root = expandHomeDir(basicMemoryRoot || '~/basic-memory')
  const src = join(root, 'archive', 'worktrees', `${noteTitle}.md`)
  const dstDir = join(root, 'worktrees')
  const dst = join(dstDir, `${noteTitle}.md`)
  if (!(await pathExists(src)) || (await pathExists(dst))) {
    return false
  }
  await mkdir(dstDir, { recursive: true })
  const content = (await readFile(src, 'utf8')).replace(
    /^status:\s*["']?archived["']?\s*$/m,
    'status: "active"'
  )
  await writeFile(src, content, 'utf8')
  await rename(src, dst)
  return true
}

export async function probeRequirementWorkspace(
  state: OrchestrationBoardState,
  requirement: RequirementItem
): Promise<ProbedRequirementWorkspace> {
  const idParts = parseWorktreeIdParts(requirement.worktreeId)
  const worktreePath = requirement.worktreePath || idParts.path
  const runningSubtasks = state.subtasks
    .filter((sub) => sub.requirementId === requirement.id && sub.status === 'running')
    .map((sub) => ({ id: sub.id, seq: sub.seq, title: sub.title }))
  const blockers: string[] = []
  const warnings: string[] = []
  if (runningSubtasks.length > 0) {
    blockers.push(`存在 ${runningSubtasks.length} 个进行中任务，请先暂停或完成再拆卸工作区`)
  }

  let workspaceKind: RequirementWorkspaceKind = 'unbound'
  let baseRepoPath: string | null = null
  let branch = requirement.branch
  let sddManifestJson: string | null = null
  let sddRepoCount = 0
  let untrackedMetaFiles: string[] = []

  if (worktreePath) {
    if (!(await pathExists(worktreePath))) {
      workspaceKind = 'missing'
      warnings.push('本地目录已不存在，可直接归档或清理看板记录')
    } else {
      const gitMarker = join(worktreePath, '.git')
      const manifestPath = join(worktreePath, '.sdd-workspace', 'manifest.json')
      const gitStat = await lstat(gitMarker).catch(() => null)
      baseRepoPath = await resolveBaseRepoPath(worktreePath)
      const branchRes = await runProcess({
        program: 'git',
        args: ['-C', worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'],
        timeoutMs: 5000
      }).catch(() => null)
      if (branchRes?.code === 0 && branchRes.stdout.trim()) {
        branch = branchRes.stdout.trim()
      }
      if (gitStat?.isDirectory() || requirement.isMainWorktree) {
        workspaceKind = 'main_repo'
        warnings.push('该目录为主基座仓（共享 .git），仅支持「看板归档/隐藏」，禁止删除磁盘目录')
      } else if (await pathExists(manifestPath)) {
        workspaceKind = 'sdd_ws'
        sddManifestJson = await readFile(manifestPath, 'utf8').catch(() => null)
        try {
          const parsed = sddManifestJson
            ? (JSON.parse(sddManifestJson) as { repos?: unknown[] })
            : null
          sddRepoCount = Array.isArray(parsed?.repos) ? parsed.repos.length : 0
        } catch {
          sddRepoCount = 0
        }
        untrackedMetaFiles = await listUntrackedSddMetaFiles(worktreePath)
        if (untrackedMetaFiles.length > 0) {
          warnings.push(
            `.sdd-workspace/ 下有 ${untrackedMetaFiles.length} 个未入库文件（${untrackedMetaFiles.slice(0, 3).join('、')}），直接拆卸会一并清除`
          )
        }
        const sddScript = baseRepoPath ? join(baseRepoPath, 'scripts', 'sdd-ws') : null
        if (sddScript && (await pathExists(sddScript))) {
          const dryRun = await runProcess({
            program: 'python3',
            args: [sddScript, 'down', basename(worktreePath)],
            cwd: baseRepoPath!,
            timeoutMs: 15_000
          }).catch(() => null)
          if (dryRun && dryRun.code !== 0) {
            const lines = `${dryRun.stderr}\n${dryRun.stdout}`
              .split('\n')
              .map((line) => line.trim())
              .filter((line) => line.startsWith('- ') || line.startsWith('ERROR:'))
            blockers.push(...(lines.length > 0 ? lines.slice(0, 5) : ['sdd-ws down 预检未通过']))
          }
        }
      } else if (gitStat?.isFile()) {
        workspaceKind = 'git_worktree'
        const statusRes = await runProcess({
          program: 'git',
          args: ['-C', worktreePath, 'status', '--porcelain'],
          timeoutMs: 5000
        }).catch(() => null)
        const dirtyCount = statusRes?.stdout.split('\n').filter((line) => line.trim()).length ?? 0
        if (dirtyCount > 0) {
          blockers.push(`工作区存在 ${dirtyCount} 个未提交/未跟踪改动`)
        }
      } else {
        workspaceKind = 'main_repo'
        warnings.push('非标准 linked worktree，仅支持看板归档/隐藏')
      }
    }
  }

  const repoLabel = requirement.repoName || (baseRepoPath ? basename(baseRepoPath) : null)
  const l2 = await resolveL2NotePath(state.memory.basicMemoryRoot, repoLabel, branch)
  const canRemoveDisk = workspaceKind === 'sdd_ws' || workspaceKind === 'git_worktree'
  const canDeleteLocalBranch =
    canRemoveDisk &&
    Boolean(branch && branch !== 'HEAD' && branch !== 'main' && branch !== 'master')

  return {
    preflight: {
      requirementId: requirement.id,
      requirementName: requirement.name,
      workspaceKind,
      worktreeId: requirement.worktreeId,
      worktreePath,
      baseRepoPath,
      branch,
      canRemoveDisk,
      canDeleteLocalBranch,
      runningSubtasks,
      blockers,
      warnings,
      untrackedMetaFiles,
      l2NotePath: l2.path,
      sddRepoCount
    },
    sddManifestJson,
    l2NoteTitle: l2.title,
    repoId: idParts.repoId
  }
}
