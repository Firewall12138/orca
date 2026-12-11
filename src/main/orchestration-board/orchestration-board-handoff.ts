import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  BasicMemoryHandoffResult,
  GitWorktreeInspectResult,
  RequirementItem,
  StagingCard,
  StagingSuggestion,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'

function expandHome(inputPath: string): string {
  if (inputPath === '~') {
    return homedir()
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return join(homedir(), inputPath.slice(2))
  }
  return inputPath
}

function sanitizeNoteSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export async function inspectGitWorktree(worktreePath: string): Promise<GitWorktreeInspectResult> {
  if (!worktreePath) {
    return { dirtyCount: 0, diffStat: '', behindMainCount: 0, branch: '' }
  }
  try {
    const [statusOut, diffOut, branchOut] = await Promise.all([
      runProcess({
        program: 'git',
        args: ['-C', worktreePath, 'status', '--porcelain'],
        timeoutMs: 5000
      }).catch(() => ({ code: 1, stdout: '' })),
      runProcess({
        program: 'git',
        args: ['-C', worktreePath, 'diff', '--stat'],
        timeoutMs: 5000
      }).catch(() => ({ code: 1, stdout: '' })),
      runProcess({
        program: 'git',
        args: ['-C', worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'],
        timeoutMs: 4000
      }).catch(() => ({ code: 1, stdout: '' }))
    ])
    const dirtyLines = statusOut.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    let behindMainCount = 0
    for (const ref of ['origin/master', 'origin/main']) {
      try {
        const res = await runProcess({
          program: 'git',
          args: ['-C', worktreePath, 'rev-list', '--count', `HEAD..${ref}`],
          timeoutMs: 4000
        })
        if (res.code === 0) {
          behindMainCount = Number.parseInt(res.stdout.trim(), 10) || 0
          break
        }
      } catch {
        // Try next default branch name.
      }
    }
    return {
      dirtyCount: dirtyLines.length,
      diffStat: diffOut.stdout.trim(),
      behindMainCount,
      branch: branchOut.stdout.trim()
    }
  } catch {
    return { dirtyCount: 0, diffStat: '', behindMainCount: 0, branch: '' }
  }
}

/**
 * Cross-Agent handoff writer strictly honoring the single-file L2 rule:
 * `~/basic-memory/worktrees/活跃需求-<repo>-<branch>.md` (Obsidian `title === filename`).
 */
export async function writeBasicMemoryCrossAgentHandoff(input: {
  basicMemoryRoot: string
  requirement: RequirementItem
  subtask: SubtaskItem
  fromAgent: string
  toAgent: string
  toModel: string
  toEffort: string
  userNote?: string
}): Promise<BasicMemoryHandoffResult> {
  const repo = sanitizeNoteSegment(
    input.requirement.repoName ||
      (input.requirement.worktreePath ? basename(input.requirement.worktreePath) : 'workspace')
  )
  const branch = sanitizeNoteSegment(input.requirement.branch || input.requirement.name || 'main')
  const noteTitle = `活跃需求-${repo}-${branch}`
  const worktreesDir = join(expandHome(input.basicMemoryRoot || '~/basic-memory'), 'worktrees')
  await mkdir(worktreesDir, { recursive: true })
  const notePath = join(worktreesDir, `${noteTitle}.md`)

  const gitInfo = input.requirement.worktreePath
    ? await inspectGitWorktree(input.requirement.worktreePath)
    : null
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  const anchor = `handoff-${input.subtask.seq}-${Date.now().toString(36)}`
  const diffSummary = gitInfo?.diffStat || input.subtask.diffStat || '无未提交改动'
  const block = [
    '',
    `### 跨 Agent 交接 · #${input.subtask.seq} ${input.subtask.title} (${stamp})`,
    `- [handoff] 锚点 \`${anchor}\`：\`${input.fromAgent}\` -> \`${input.toAgent} / ${input.toModel} (${input.toEffort})\``,
    ...(input.userNote?.trim() ? [`- [note] 交接说明：${input.userNote.trim()}`] : []),
    ...(input.subtask.notes ? [`- [context] 已有进展：${input.subtask.notes.slice(0, 400)}`] : []),
    `- [diff] 工作区状态：${diffSummary.split('\n').slice(-2).join(' | ')}`,
    ''
  ].join('\n')

  let existing = ''
  try {
    existing = await readFile(notePath, 'utf8')
  } catch {
    existing = [
      '---',
      `title: ${noteTitle}`,
      'type: worktree-context',
      'status: active',
      'tags:',
      '  - worktree',
      '  - handoff',
      '---',
      '',
      `# ${noteTitle}`,
      '',
      '## 置顶定论与约束',
      ...(input.requirement.constraints.length > 0
        ? input.requirement.constraints.map((line) => `- [constraint] ${line}`)
        : ['- [context] 由 Orca 多需求编排看板初始化']),
      '',
      '## 交接与进度记录',
      ''
    ].join('\n')
  }
  await writeFile(notePath, `${existing.trimEnd()}\n${block}`, 'utf8')
  return {
    notePath,
    anchor,
    appended: true,
    summaryLine: `已写入 L2 交接锚点 ${anchor} (${input.fromAgent} -> ${input.toAgent})`
  }
}

/** Generate concise <=10-char requirement/big-task titles from raw pasted PRD/chat context. */
export function deriveConciseRequirementSeed(rawContext: string): {
  requirementName: string
  bigTaskTitle: string
  subtaskTitle: string
} {
  const cleaned = rawContext
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#>*`[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) {
    return {
      requirementName: '新需求',
      bigTaskTitle: '方案梳理',
      subtaskTitle: '整理首期上下文与拆解'
    }
  }
  const firstClause = cleaned.split(/[。！？!?\n,;；，]/)[0]?.trim() || cleaned
  const reqName = firstClause.slice(0, 10)
  const isBug = /报错|异常|bug|修复|失败|500|403|超时|漏/i.test(cleaned)
  const isData = /hive|dorado|sql|分区|刷数|离线|指标|打点/i.test(cleaned)
  const bigTaskTitle = isBug ? '缺陷排查修复' : isData ? '数据核验治理' : '方案与开发'
  const subtaskTitle = firstClause.slice(0, 22)
  return {
    requirementName: reqName,
    bigTaskTitle,
    subtaskTitle
  }
}

/** Zero-teleport silent classifier: scores candidate requirements without moving cards. */
export function suggestRequirementForStagingCard(
  card: Pick<StagingCard, 'title' | 'body'>,
  requirements: readonly RequirementItem[]
): StagingSuggestion | null {
  const haystack = `${card.title} ${card.body}`.toLowerCase()
  if (!haystack.trim() || requirements.length === 0) {
    return null
  }
  let best: { req: RequirementItem; score: number; matched: string } | null = null
  for (const req of requirements) {
    const tokens = [req.name, req.branch ?? '', req.repoName ?? '']
      .flatMap((part) => part.toLowerCase().split(/[^a-z0-9\u4e00-\u9fa5]+/))
      .filter((token) => token.length >= 2)
    let score = 0
    let matched = ''
    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += token.length >= 4 ? 0.55 : 0.35
        if (!matched) {
          matched = token
        }
      }
    }
    if (score >= 0.35 && (!best || score > best.score)) {
      best = { req, score: Math.min(0.96, score), matched }
    }
  }
  if (!best) {
    return null
  }
  return {
    requirementId: best.req.id,
    requirementName: best.req.name,
    confidence: best.score,
    reason: `命中关键词「${best.matched}」`
  }
}
