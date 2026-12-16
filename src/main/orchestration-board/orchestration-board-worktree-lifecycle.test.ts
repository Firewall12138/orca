import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DashboardSnapshot } from '../../shared/agent-status/presentation/dashboard-snapshot'
import {
  archiveRequirementInState,
  mergeRequirementCardsInState,
  restoreArchiveSnapshot
} from '../../shared/orchestration-board/orchestration-board-archive'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import type { Worktree } from '../../shared/worktree/types'
import { syncWorkspacesIntoRequirements } from '../../renderer/src/components/orchestration-board/orchestration-board-workspace-sync'
import { withoutBoardHiddenWorktrees } from '../../renderer/src/components/orchestration-board/board-hidden-worktrees'
import {
  archiveL2NoteFile,
  probeRequirementWorkspace,
  restoreL2NoteFile
} from './orchestration-board-worktree-probe'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBoardState(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-a',
    requirements: [
      {
        id: 'req-a',
        name: 'multi-poi-opt',
        worktreeId: 'repo-1::/tmp/ws/multi-poi-opt',
        worktreePath: '/tmp/ws/multi-poi-opt',
        repoName: 'local_review_sdd',
        branch: 'feat/multi-poi-opt',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      },
      {
        id: 'req-b',
        name: 'location_interface_opt',
        worktreeId: 'repo-1::/tmp/ws/location_interface_opt',
        worktreePath: '/tmp/ws/location_interface_opt',
        repoName: 'local_review_sdd',
        branch: 'feat/location_interface_opt',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-a',
        requirementId: 'req-a',
        title: '主链路开发',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'bt-b',
        requirementId: 'req-b',
        title: '接口优化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ],
    subtasks: [
      {
        id: 'sub-1',
        seq: 42,
        requirementId: 'req-a',
        bigTaskId: 'bt-a',
        title: '多地点投稿推全',
        status: 'running',
        engine: DEFAULT_ENGINE,
        slotId: 'slot-1',
        queueOrder: 0,
        runs: [],
        activeRunId: null,
        externalWaitId: null,
        diffStat: null,
        question: null,
        replyDraft: null,
        feishuOrigin: null,
        attachments: [],
        notes: '保留完整上下文',
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration board worktree lifecycle & bidirectional sync', () => {
  it('archives and losslessly restores a requirement snapshot while toggling hiddenWorktreeIds', () => {
    const initial = makeBoardState()
    const archived = archiveRequirementInState(initial, {
      requirementId: 'req-a',
      reason: '阶段结项',
      workspaceMeta: {
        workspaceKind: 'sdd_ws',
        baseRepoPath: '/tmp/base',
        worktreePath: '/tmp/ws/multi-poi-opt',
        branch: 'feat/multi-poi-opt',
        sddManifestJson: '{"workspace":"multi-poi-opt","repos":[]}',
        l2NoteTitle: '活跃需求-local_review_sdd-feat-multi-poi-opt',
        diskRemoved: true
      },
      now: 2000
    })

    expect(archived.requirements.map((r) => r.id)).toEqual(['req-b'])
    expect(archived.subtasks).toHaveLength(0)
    expect(archived.hiddenWorktreeIds).toContain('repo-1::/tmp/ws/multi-poi-opt')
    expect(archived.archive[0]?.kind).toBe('archived_requirement')

    const restored = restoreArchiveSnapshot(archived, archived.archive[0]!.id, 3000)
    expect(restored.requirements.map((r) => r.id)).toContain('req-a')
    expect(restored.activeRequirementId).toBe('req-a')
    expect(restored.hiddenWorktreeIds).not.toContain('repo-1::/tmp/ws/multi-poi-opt')
    expect(restored.subtasks[0]?.status).toBe('waiting')
    expect(restored.subtasks[0]?.slotId).toBeNull()
  })

  it('merges source requirement tasks into target and archives source metadata', () => {
    const initial = makeBoardState()
    initial.bigTasks[0]!.slots = [
      {
        id: 'slot-old-base',
        label: '主对话 #1',
        kind: 'persistent',
        busySubtaskId: 'sub-1',
        sessionId: 'sess-bound-to-old-worktree',
        tabId: 'tab-old',
        engine: DEFAULT_ENGINE,
        lastUsedAt: 1000
      }
    ]
    initial.bigTasks[1]!.title = '主链路开发'
    const merged = mergeRequirementCardsInState(initial, {
      sourceRequirementId: 'req-a',
      targetRequirementId: 'req-b',
      reason: '合并为单一需求',
      workspaceMeta: {
        workspaceKind: 'sdd_ws',
        baseRepoPath: '/tmp/base',
        worktreePath: '/tmp/ws/multi-poi-opt',
        branch: 'feat/multi-poi-opt',
        diskRemoved: true
      },
      now: 2500
    })

    expect(merged.requirements.map((r) => r.id)).toEqual(['req-b'])
    expect(merged.subtasks[0]?.requirementId).toBe('req-b')
    expect(merged.subtasks[0]?.bigTaskId).toBe('bt-b')
    expect(merged.subtasks[0]?.status).toBe('waiting')
    expect(merged.subtasks[0]?.slotId).toBeNull()
    expect(merged.bigTasks.filter((bt) => bt.requirementId === 'req-b')).toHaveLength(1)
    expect(merged.bigTasks.every((bt) => bt.slots.every((slot) => slot.sessionId === null))).toBe(
      true
    )
    expect(merged.archive[0]?.kind).toBe('archived_requirement')
    expect(merged.archive[0]?.targetId).toBe('req-b')
  })

  it('filters board-hidden worktrees (including main base repo) out of sidebar visible list', () => {
    const rows = [
      { id: 'repo-1::/tmp/local_review_sdd', isMainWorktree: true },
      { id: 'repo-1::/tmp/ws/multi-poi-opt', isMainWorktree: false }
    ]
    const hidden = new Set(['repo-1::/tmp/local_review_sdd'])
    expect(withoutBoardHiddenWorktrees(rows, hidden).map((r) => r.id)).toEqual([
      'repo-1::/tmp/ws/multi-poi-opt'
    ])
    expect(withoutBoardHiddenWorktrees(rows, new Set()).map((r) => r.id)).toEqual([
      'repo-1::/tmp/local_review_sdd',
      'repo-1::/tmp/ws/multi-poi-opt'
    ])
  })

  it('respects hiddenWorktreeIds and auto-archives externally removed Orca worktrees', () => {
    const initial: OrchestrationBoardState = {
      ...makeBoardState(),
      hiddenWorktreeIds: ['repo-1::/tmp/base-main']
    }
    const snapshot = {
      cards: [],
      workspaces: [
        {
          repoId: 'repo-1',
          worktreeId: 'repo-1::/tmp/base-main',
          repoName: 'local_review_sdd',
          worktreeName: 'feature-base',
          hostKind: 'local',
          executionHostId: 'local',
          workspaceKind: 'git'
        },
        {
          repoId: 'repo-1',
          worktreeId: 'repo-1::/tmp/ws/location_interface_opt',
          repoName: 'local_review_sdd',
          worktreeName: 'location_interface_opt',
          hostKind: 'local',
          executionHostId: 'local',
          workspaceKind: 'git'
        }
      ]
    } as unknown as DashboardSnapshot

    const worktreesByRepo = {
      'repo-1': [
        {
          id: 'repo-1::/tmp/ws/location_interface_opt',
          repoId: 'repo-1',
          path: '/tmp/ws/location_interface_opt',
          branch: 'feat/location_interface_opt-aijunbo',
          displayName: 'location_interface_opt',
          isMainWorktree: false
        }
      ] as unknown as Worktree[]
    }

    const synced = syncWorkspacesIntoRequirements(initial, snapshot, new Set(), worktreesByRepo)
    // Hidden main checkout must never be re-added; externally removed req-a is auto-archived.
    expect(synced.requirements.map((r) => r.id)).toEqual(['req-b'])
    expect(synced.requirements[0]?.branch).toBe('feat/location_interface_opt-aijunbo')
    expect(
      synced.archive.some(
        (entry) => entry.kind === 'archived_requirement' && entry.title === 'multi-poi-opt'
      )
    ).toBe(true)
  })

  it('probes real git main repo vs linked worktree and round-trips L2 note archive/restore', async () => {
    const sandbox = makeTempDir('orca-wt-lifecycle-')
    const mainRepo = join(sandbox, 'demo-repo')
    const linkedWt = join(sandbox, 'demo-wt')
    const memRoot = join(sandbox, 'basic-memory')
    mkdirSync(mainRepo, { recursive: true })
    execFileSync('git', ['-C', mainRepo, 'init', '-b', 'main'], { stdio: 'ignore' })
    execFileSync('git', ['-C', mainRepo, 'config', 'user.email', 'test@example.com'])
    execFileSync('git', ['-C', mainRepo, 'config', 'user.name', 'Test'])
    writeFileSync(join(mainRepo, 'README.md'), 'hello\n', 'utf8')
    execFileSync('git', ['-C', mainRepo, 'add', 'README.md'])
    execFileSync('git', ['-C', mainRepo, 'commit', '-m', 'init'], { stdio: 'ignore' })
    execFileSync('git', ['-C', mainRepo, 'worktree', 'add', '-b', 'feat/demo', linkedWt], {
      stdio: 'ignore'
    })

    const state: OrchestrationBoardState = {
      ...createInitialOrchestrationBoardState(),
      memory: { ...createInitialOrchestrationBoardState().memory, basicMemoryRoot: memRoot }
    }
    const mainProbe = await probeRequirementWorkspace(state, {
      id: 'r-main',
      name: 'demo-repo',
      worktreeId: `repo::${mainRepo}`,
      worktreePath: mainRepo,
      repoName: 'demo-repo',
      branch: 'main',
      assignedBotId: null,
      constraints: [],
      autoNamingPending: false,
      lastActiveAt: 1,
      createdAt: 1
    })
    expect(mainProbe.preflight.workspaceKind).toBe('main_repo')
    expect(mainProbe.preflight.canRemoveDisk).toBe(false)

    const wtProbe = await probeRequirementWorkspace(state, {
      id: 'r-wt',
      name: 'demo-wt',
      worktreeId: `repo::${linkedWt}`,
      worktreePath: linkedWt,
      repoName: 'demo-repo',
      branch: 'feat/demo',
      assignedBotId: null,
      constraints: [],
      autoNamingPending: false,
      lastActiveAt: 1,
      createdAt: 1
    })
    expect(wtProbe.preflight.workspaceKind).toBe('git_worktree')
    expect(wtProbe.preflight.canRemoveDisk).toBe(true)
    expect(wtProbe.preflight.canDeleteLocalBranch).toBe(true)

    const noteDir = join(memRoot, 'worktrees')
    mkdirSync(noteDir, { recursive: true })
    const title = '活跃需求-demo-repo-feat-demo'
    writeFileSync(
      join(noteDir, `${title}.md`),
      '---\ntitle: "活跃需求-demo-repo-feat-demo"\nstatus: "active"\n---\n# body\n',
      'utf8'
    )
    expect(await archiveL2NoteFile(memRoot, title, '已完成验证')).toBe(true)
    const archivedContent = readFileSync(
      join(memRoot, 'archive', 'worktrees', `${title}.md`),
      'utf8'
    )
    expect(archivedContent).toContain('status: "archived"')
    expect(archivedContent).toContain('已完成验证')

    expect(await restoreL2NoteFile(memRoot, title)).toBe(true)
    const reopenedContent = readFileSync(join(memRoot, 'worktrees', `${title}.md`), 'utf8')
    expect(reopenedContent).toContain('status: "active"')
  })
})
