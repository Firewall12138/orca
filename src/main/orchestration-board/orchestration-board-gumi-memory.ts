import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  addBotMemoryFact,
  botMemoryChange,
  botMemoryDate,
  parseBotMemoryFacts
} from '../../shared/bot-memory-lines'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { botHomeFolder, botsRootFolder } from '../bots/bot-home'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { resolveBoundRoleBot } from './orchestration-board-bot-resolver'
import { orchestrationBoardStore } from './orchestration-board-store'

const MAX_TRIAGE_LOG_ENTRIES = 240
const MAX_GUMI_ROUTING_FACTS = 40
const MAX_PROMPT_MEMORY_FACTS = 15
const MAX_PROMPT_MEMORY_CHARS = 1200

const MEMORY_SEED_HEADER = [
  '# Memory',
  '',
  'One line per fact, newest first. Longer notes go in memory/<topic>.md.',
  ''
].join('\n')

const TRIAGE_LOG_HEADER = [
  '# GUMI 收件分拣与装配流水',
  '',
  '记录 GUMI 静默分拣待办、装配需求/小任务以及主人的采纳与纠偏反馈（最新在前）。',
  ''
].join('\n')

const ROUTING_FACT_PREFIX_RE = /^\[(分拣规则|分拣纠偏)\]\s*「([^」]+)」/

let logWriteQueue: Promise<void> = Promise.resolve()

function enqueueLogWrite<T>(work: () => Promise<T>): Promise<T> {
  const next = logWriteQueue.then(work, work)
  logWriteQueue = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export function cleanGumiInline(raw: string | null | undefined, maxLen: number): string {
  if (!raw) {
    return ''
  }
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/@_user_\d+/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

function formatLocalStamp(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`
}

export function findGumiBot(runtime?: OrcaRuntimeService): Bot | null {
  const state = orchestrationBoardStore.peekState()
  if (state) {
    return resolveBoundRoleBot(runtime, state, 'intake')
  }
  const list = runtime?.bots?.list?.() ?? []
  return list.find((bot) => bot.name.trim().toLowerCase() === 'gumi') ?? null
}

export function shouldSkipUnboundGumiDiskWrite(
  runtime?: OrcaRuntimeService,
  overrideDir?: string
): boolean {
  if (overrideDir) {
    return false
  }
  const state = orchestrationBoardStore.peekState()
  if (!state) {
    return false
  }
  return resolveBoundRoleBot(runtime, state, 'intake') === null
}

export function resolveGumiHomeDir(runtime?: OrcaRuntimeService, overrideDir?: string): string {
  if (overrideDir) {
    return overrideDir
  }
  const root = botsRootFolder()
  const gumi = findGumiBot(runtime)
  return gumi ? botHomeFolder(gumi, root) : join(root, 'gumi')
}

export type GumiRoutingMemoryInput = {
  clue: string
  actualReqName: string
  suggestedReqName?: string | null
  kind: 'accepted' | 'corrected' | 'manual'
  at?: number
}

function normalizeClueKey(clue: string): string {
  return clue
    .toLowerCase()
    .replace(/[\s，。、；：,.!?;:「」"'()（）[\]]+/g, '')
    .trim()
}

export function formatGumiRoutingFact(input: GumiRoutingMemoryInput): string | null {
  const clue = cleanGumiInline(input.clue, 36)
  const target = cleanGumiInline(input.actualReqName, 40)
  if (!clue || !target) {
    return null
  }
  const prevSuggested = cleanGumiInline(input.suggestedReqName, 40)
  if (input.kind === 'corrected' && prevSuggested && prevSuggested !== target) {
    return `[分拣纠偏] 「${clue}」应归属需求「${target}」（原建议「${prevSuggested}」不适用）`
  }
  const tag = input.kind === 'accepted' ? '已采纳' : '主人手动归类'
  return `[分拣规则] 「${clue}」→ 需求「${target}」（${tag}）`
}

/**
 * Pure update for GUMI's MEMORY.md: inserts the newest routing rule at the top, replaces any older
 * auto-learned rule for the same clue, and caps auto-learned routing rows so owner-written facts
 * remain untouched and MEMORY.md stays well below Orca's 200-line session cap.
 */
export function upsertGumiRoutingMemoryText(
  existingText: string,
  input: GumiRoutingMemoryInput
): string {
  const factText = formatGumiRoutingFact(input)
  if (!factText) {
    return existingText
  }
  const base = existingText.trim() ? existingText : MEMORY_SEED_HEADER
  const clueKey = normalizeClueKey(cleanGumiInline(input.clue, 36))
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const lines = base.split(/\r?\n/)
  const parsedFacts = parseBotMemoryFacts(base)
  const dropIndices = new Set<number>()
  let autoCount = 0

  for (const fact of parsedFacts) {
    const match = ROUTING_FACT_PREFIX_RE.exec(fact.text)
    if (!match) {
      continue
    }
    const existingClueKey = normalizeClueKey(match[2] ?? '')
    if (existingClueKey && existingClueKey === clueKey) {
      dropIndices.add(fact.line)
      continue
    }
    autoCount += 1
    if (autoCount >= MAX_GUMI_ROUTING_FACTS) {
      dropIndices.add(fact.line)
    }
  }

  const pruned =
    dropIndices.size > 0 ? lines.filter((_line, index) => !dropIndices.has(index)).join(eol) : base
  const date = botMemoryDate(new Date(input.at ?? Date.now()))
  return addBotMemoryFact(pruned, factText, date)
}

/**
 * Reads GUMI's MEMORY.md and extracts durable hints for prompt injection, prioritizing
 * corrections and routing rules while respecting the prompt budget.
 */
export async function readGumiMemoryHints(options?: {
  runtime?: OrcaRuntimeService
  homeDir?: string
}): Promise<string[]> {
  if (shouldSkipUnboundGumiDiskWrite(options?.runtime, options?.homeDir)) {
    return []
  }
  const homeDir = resolveGumiHomeDir(options?.runtime, options?.homeDir)
  let raw: string
  try {
    raw = await readFile(join(homeDir, 'MEMORY.md'), 'utf8')
  } catch {
    return []
  }
  const facts = parseBotMemoryFacts(raw)
  if (facts.length === 0) {
    return []
  }
  // Put corrections first, then explicit routing rules, then general owner facts; newest first within each tier.
  const ranked = [...facts].sort((a, b) => {
    const score = (text: string) =>
      text.startsWith('[分拣纠偏]') || text.startsWith('[命名纠偏]')
        ? 0
        : text.startsWith('[分拣规则]')
          ? 1
          : 2
    const diff = score(a.text) - score(b.text)
    return diff !== 0 ? diff : a.line - b.line
  })
  const picked: string[] = []
  let chars = 0
  for (const fact of ranked) {
    if (picked.length >= MAX_PROMPT_MEMORY_FACTS) {
      break
    }
    const line = fact.text.trim()
    if (!line || chars + line.length + 4 > MAX_PROMPT_MEMORY_CHARS) {
      continue
    }
    picked.push(line)
    chars += line.length + 4
  }
  return picked
}

export function formatGumiMemoryPromptBlock(hints: readonly string[]): string | null {
  if (hints.length === 0) {
    return null
  }
  return [
    '--- GUMI 历史沉淀记忆（优先遵循主人已确认与纠偏过的归属/命名偏好）---',
    ...hints.map((line) => `- ${line}`)
  ].join('\n')
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  await rename(tmpPath, filePath)
}

export async function appendGumiTriageLog(
  entryLine: string,
  options?: { runtime?: OrcaRuntimeService; homeDir?: string; at?: number }
): Promise<string> {
  if (shouldSkipUnboundGumiDiskWrite(options?.runtime, options?.homeDir)) {
    return ''
  }
  const homeDir = resolveGumiHomeDir(options?.runtime, options?.homeDir)
  const memoryDir = join(homeDir, 'memory')
  const logPath = join(memoryDir, 'triage-log.md')
  const stamp = formatLocalStamp(options?.at ?? Date.now())
  const formattedLine = `- ${stamp} | ${cleanGumiInline(entryLine, 260)}`

  await enqueueLogWrite(async () => {
    await mkdir(memoryDir, { recursive: true })
    const existing = await readFile(logPath, 'utf8').catch(() => '')
    const existingBullets = existing
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith('- '))
    const nextBullets = [formattedLine, ...existingBullets].slice(0, MAX_TRIAGE_LOG_ENTRIES)
    const content = `${TRIAGE_LOG_HEADER}${nextBullets.join('\n')}\n`
    await atomicWriteFile(logPath, content)
  })
  return logPath
}

export async function ensureGumiHomeSession(
  runtime: OrcaRuntimeService | undefined,
  gumi: Bot
): Promise<string | null> {
  if (!runtime?.bots?.enabled()) {
    return null
  }
  try {
    return await runtimeBotChats(runtime).ensure(gumi.id, 'owner')
  } catch {
    return gumi.chatSessionId ?? null
  }
}

export async function recordGumiRoutingMemory(
  input: GumiRoutingMemoryInput,
  options?: { runtime?: OrcaRuntimeService; homeDir?: string }
): Promise<boolean> {
  if (shouldSkipUnboundGumiDiskWrite(options?.runtime, options?.homeDir)) {
    return false
  }
  const factText = formatGumiRoutingFact(input)
  if (!factText) {
    return false
  }
  const homeDir = resolveGumiHomeDir(options?.runtime, options?.homeDir)
  const gumi = findGumiBot(options?.runtime)

  if (options?.runtime?.bots && gumi && !options.homeDir) {
    try {
      const sessionId = (await ensureGumiHomeSession(options.runtime, gumi)) ?? `gumi:${gumi.id}`
      await options.runtime.bots.memory.change(
        gumi.id,
        homeDir,
        { kind: 'bot', sessionId },
        (file) => botMemoryChange(file, upsertGumiRoutingMemoryText(file, input))
      )
      return true
    } catch (error) {
      console.warn('[gumi] BotMemoryRecord write failed, falling back to file write', error)
    }
  }

  await enqueueLogWrite(async () => {
    await mkdir(homeDir, { recursive: true })
    const memPath = join(homeDir, 'MEMORY.md')
    const current = await readFile(memPath, 'utf8').catch(() => MEMORY_SEED_HEADER)
    const next = upsertGumiRoutingMemoryText(current, input)
    if (next !== current) {
      await atomicWriteFile(memPath, next)
    }
  })
  return true
}
