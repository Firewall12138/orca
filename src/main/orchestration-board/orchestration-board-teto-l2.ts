import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type {
  RequirementItem,
  TetoDistillKind
} from '../../shared/orchestration-board/orchestration-board-types'
import { updateBranchNote } from './orchestration-board-branch-note'

export const TETO_KIND_LABELS: Record<TetoDistillKind, string> = {
  complete_subtask: '小任务完成收口',
  absorb_subtask: '吸收小任务结论',
  merge_big_tasks: '大任务记忆合流'
}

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

export async function syncTetoDistillToL2Note(input: {
  basicMemoryRoot: string
  requirement: RequirementItem
  bigTaskTitle: string
  kind: TetoDistillKind
  sourceTitle: string
  sourceSeq?: number
  summary: string
  l2Bullets: readonly string[]
}): Promise<string | null> {
  if (!input.summary && input.l2Bullets.length === 0) {
    return null
  }
  const repo = sanitizeNoteSegment(
    input.requirement.repoName ||
      (input.requirement.worktreePath ? basename(input.requirement.worktreePath) : '')
  )
  const branch = sanitizeNoteSegment(input.requirement.branch || input.requirement.name || '')
  if (!repo || !branch) {
    return null
  }
  const noteTitle = `活跃需求-${repo}-${branch}`
  const worktreesDir = join(expandHome(input.basicMemoryRoot || '~/basic-memory'), 'worktrees')
  await mkdir(worktreesDir, { recursive: true })
  const notePath = join(worktreesDir, `${noteTitle}.md`)

  await updateBranchNote(notePath, (current) => {
    let content =
      current ??
      [
        '---',
        `title: ${noteTitle}`,
        'type: worktree-context',
        'status: active',
        'tags:',
        '  - worktree',
        '  - teto-distill',
        '---',
        '',
        `# ${noteTitle}`,
        '',
        '## 置顶定论与约束',
        ...(input.requirement.constraints.length > 0
          ? input.requirement.constraints.map((line) => `- [constraint] ${line}`)
          : ['- [context] 由 Orca 多需求编排看板初始化']),
        '',
        '## Teto 记忆合流记录',
        ''
      ].join('\n')
    const durableBullets = input.l2Bullets.filter(
      (line) => /^\[(decision|constraint|pitfall)\]/i.test(line) && !content.includes(line)
    )
    if (durableBullets.length > 0) {
      const pinnedHeading = '## 置顶定论与约束'
      const idx = content.indexOf(pinnedHeading)
      if (idx !== -1) {
        const afterHeading = idx + pinnedHeading.length
        const nextSectionIdx = content.indexOf('\n## ', afterHeading)
        const insertAt = nextSectionIdx === -1 ? content.length : nextSectionIdx
        const snippet = `\n${durableBullets.map((b) => `- ${b}`).join('\n')}`
        content = `${content.slice(0, insertAt).trimEnd()}${snippet}\n${content.slice(insertAt)}`
      }
    }

    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
    const refLabel =
      input.sourceSeq !== undefined ? `#${input.sourceSeq} ${input.sourceTitle}` : input.sourceTitle
    const entryLines = [
      '',
      `### ${TETO_KIND_LABELS[input.kind]} · ${input.bigTaskTitle} / ${refLabel} (${stamp})`,
      ...(input.summary ? [`- [progress] ${input.summary}`] : []),
      ...input.l2Bullets.map((b) => `- ${b}`),
      ''
    ].join('\n')

    const logHeading = '## Teto 记忆合流记录'
    content = content.includes(logHeading)
      ? `${content.trimEnd()}\n${entryLines}`
      : `${content.trimEnd()}\n\n${logHeading}\n${entryLines}`
    return content
  })
  return notePath
}
