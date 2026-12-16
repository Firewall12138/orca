import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  addBotMemoryFact,
  botMemoryChange,
  botMemoryDate,
  parseBotMemoryFacts
} from '../../shared/bot-memory-lines'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { writeGumiHomeChatNote } from './orchestration-board-gumi-activity'
import {
  appendGumiTriageLog,
  cleanGumiInline,
  ensureGumiHomeSession,
  findGumiBot,
  resolveGumiHomeDir,
  shouldSkipUnboundGumiDiskWrite
} from './orchestration-board-gumi-memory'

export const MAX_GUMI_NAMING_CORRECTIONS = 15
const MAX_TRACKED_AUTO_TITLES = 120
const NAMING_CORRECTION_PREFIX_RE = /^\[命名纠偏\]\s*「([^」]+)」应精炼为「([^」]+)」/
const MEMORY_SEED_HEADER = [
  '# Memory',
  '',
  'One line per fact, newest first. Longer notes go in memory/<topic>.md.',
  ''
].join('\n')

export type GumiNamingCorrectionInput = {
  kind: 'subtask' | 'big_task'
  autoTitle: string
  userTitle: string
  at?: number
}

const autoRefinedTitles = new Map<string, string>()

function normalizeTitleKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s，。、；：,.!?;:「」"'()（）[\]]+/g, '')
    .trim()
}

export function rememberAutoRefinedTitle(
  kind: 'subtask' | 'big_task',
  id: string,
  title: string
): void {
  const clean = title.trim()
  if (!clean) {
    return
  }
  const key = `${kind}:${id}`
  autoRefinedTitles.delete(key)
  autoRefinedTitles.set(key, clean)
  while (autoRefinedTitles.size > MAX_TRACKED_AUTO_TITLES) {
    const oldest = autoRefinedTitles.keys().next().value
    if (!oldest) {
      break
    }
    autoRefinedTitles.delete(oldest)
  }
}

/** Detects manual owner renames of recently auto-refined subtask or bigTask titles. */
export function diffManualNamingCorrections(
  prev: OrchestrationBoardState,
  next: OrchestrationBoardState,
  tracked: Map<string, string> = autoRefinedTitles
): GumiNamingCorrectionInput[] {
  const out: GumiNamingCorrectionInput[] = []
  const nextSubsById = new Map(next.subtasks.map((s) => [s.id, s]))
  for (const prevSub of prev.subtasks) {
    const key = `subtask:${prevSub.id}`
    const autoTitle = tracked.get(key)
    if (!autoTitle) {
      continue
    }
    const nextSub = nextSubsById.get(prevSub.id)
    if (!nextSub) {
      tracked.delete(key)
      continue
    }
    if (prevSub.title === autoTitle && nextSub.title.trim() && nextSub.title !== prevSub.title) {
      tracked.delete(key)
      out.push({ kind: 'subtask', autoTitle, userTitle: nextSub.title.trim() })
    }
  }
  const nextBtsById = new Map(next.bigTasks.map((b) => [b.id, b]))
  for (const prevBt of prev.bigTasks) {
    const key = `big_task:${prevBt.id}`
    const autoTitle = tracked.get(key)
    if (!autoTitle) {
      continue
    }
    const nextBt = nextBtsById.get(prevBt.id)
    if (!nextBt) {
      tracked.delete(key)
      continue
    }
    if (prevBt.title === autoTitle && nextBt.title.trim() && nextBt.title !== prevBt.title) {
      tracked.delete(key)
      out.push({ kind: 'big_task', autoTitle, userTitle: nextBt.title.trim() })
    }
  }
  return out
}

export function formatGumiNamingCorrectionFact(input: GumiNamingCorrectionInput): string | null {
  const autoTitle = cleanGumiInline(input.autoTitle, 28)
  const userTitle = cleanGumiInline(input.userTitle, 28)
  if (!autoTitle || !userTitle || normalizeTitleKey(autoTitle) === normalizeTitleKey(userTitle)) {
    return null
  }
  return `[命名纠偏] 「${autoTitle}」应精炼为「${userTitle}」`
}

/**
 * Pure update for intake Bot MEMORY.md: prepends the newest naming correction, deduplicates
 * same-topic entries, and caps `[命名纠偏]` rows at MAX_GUMI_NAMING_CORRECTIONS (15).
 */
export function upsertGumiNamingCorrectionText(
  existingText: string,
  input: GumiNamingCorrectionInput
): string {
  const factText = formatGumiNamingCorrectionFact(input)
  if (!factText) {
    return existingText
  }
  const base = existingText.trim() ? existingText : MEMORY_SEED_HEADER
  const autoKey = normalizeTitleKey(cleanGumiInline(input.autoTitle, 28))
  const userKey = normalizeTitleKey(cleanGumiInline(input.userTitle, 28))
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const lines = base.split(/\r?\n/)
  const parsedFacts = parseBotMemoryFacts(base)
  const dropIndices = new Set<number>()
  let namingCount = 0

  for (const fact of parsedFacts) {
    const match = NAMING_CORRECTION_PREFIX_RE.exec(fact.text)
    if (!match) {
      continue
    }
    const prevAutoKey = normalizeTitleKey(match[1] ?? '')
    const prevUserKey = normalizeTitleKey(match[2] ?? '')
    if ((autoKey && prevAutoKey === autoKey) || (userKey && prevUserKey === userKey)) {
      dropIndices.add(fact.line)
      continue
    }
    namingCount += 1
    if (namingCount >= MAX_GUMI_NAMING_CORRECTIONS) {
      dropIndices.add(fact.line)
    }
  }

  const pruned =
    dropIndices.size > 0 ? lines.filter((_line, index) => !dropIndices.has(index)).join(eol) : base
  const date = botMemoryDate(new Date(input.at ?? Date.now()))
  return addBotMemoryFact(pruned, factText, date)
}

export async function recordGumiNamingCorrection(
  input: GumiNamingCorrectionInput,
  options?: { runtime?: OrcaRuntimeService; homeDir?: string }
): Promise<boolean> {
  if (shouldSkipUnboundGumiDiskWrite(options?.runtime, options?.homeDir)) {
    return false
  }
  const factText = formatGumiNamingCorrectionFact(input)
  if (!factText) {
    return false
  }
  const homeDir = resolveGumiHomeDir(options?.runtime, options?.homeDir)
  const gumi = findGumiBot(options?.runtime)
  const kindLabel = input.kind === 'big_task' ? '大任务' : '小任务'

  if (options?.runtime?.bots && gumi && !options.homeDir) {
    try {
      const sessionId = (await ensureGumiHomeSession(options.runtime, gumi)) ?? `gumi:${gumi.id}`
      await options.runtime.bots.memory.change(
        gumi.id,
        homeDir,
        { kind: 'bot', sessionId },
        (file) => botMemoryChange(file, upsertGumiNamingCorrectionText(file, input))
      )
    } catch {
      // Fallback to direct file write below.
    }
  } else {
    await mkdir(homeDir, { recursive: true })
    const memPath = join(homeDir, 'MEMORY.md')
    const current = await readFile(memPath, 'utf8').catch(() => MEMORY_SEED_HEADER)
    const next = upsertGumiNamingCorrectionText(current, input)
    if (next !== current) {
      const tmpPath = `${memPath}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmpPath, next, 'utf8')
      await rename(tmpPath, memPath)
    }
  }
  await appendGumiTriageLog(
    `[命名纠偏] ${kindLabel}「${cleanGumiInline(input.autoTitle, 28)}」→「${cleanGumiInline(input.userTitle, 28)}」`,
    { runtime: options?.runtime, homeDir: options?.homeDir, at: input.at }
  ).catch(() => undefined)
  return true
}

export async function recordGumiLabelRefinementActivity(input: {
  requirementName: string
  subtaskSeq?: number
  oldSubtaskTitle?: string
  newSubtaskTitle?: string
  subtaskSummary?: string
  oldBigTaskTitle?: string
  newBigTaskTitle?: string
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  if (shouldSkipUnboundGumiDiskWrite(input.runtime, input.homeDir)) {
    return
  }
  const at = input.at ?? Date.now()
  const parts: string[] = []
  if (input.newSubtaskTitle && input.subtaskSeq !== undefined) {
    const from = input.oldSubtaskTitle ? `「${cleanGumiInline(input.oldSubtaskTitle, 24)}」→ ` : ''
    parts.push(`#${input.subtaskSeq} ${from}「${cleanGumiInline(input.newSubtaskTitle, 24)}」`)
  }
  if (input.newBigTaskTitle) {
    const from = input.oldBigTaskTitle ? `「${cleanGumiInline(input.oldBigTaskTitle, 18)}」→ ` : ''
    parts.push(`大任务 ${from}「${cleanGumiInline(input.newBigTaskTitle, 18)}」`)
  }
  if (parts.length === 0) {
    return
  }
  const summary = cleanGumiInline(input.subtaskSummary, 60)
  const logLine = `[标题提炼] ${input.requirementName} · ${parts.join('；')}${summary ? ` · ${summary}` : ''}`
  const noteText = [
    `[分拣命名提炼] ${input.requirementName}`,
    ...parts.map((line) => `- ${line}`),
    ...(summary ? [`摘要：${summary}`] : [])
  ].join('\n')
  await Promise.allSettled([
    appendGumiTriageLog(logLine, { runtime: input.runtime, homeDir: input.homeDir, at }),
    writeGumiHomeChatNote(input.runtime, `gumi-label:${at.toString(36)}`, noteText)
  ])
}
