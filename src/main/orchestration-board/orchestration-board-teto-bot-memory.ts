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
export {
  recordTetoDistillActivity,
  recordTetoMergeCompressActivity
} from './orchestration-board-teto-activity'

const MAX_MERGE_LOG_ENTRIES = 240
const MAX_TETO_AUTO_FACTS = 40
const MAX_PROMPT_MEMORY_FACTS = 12
const MAX_PROMPT_MEMORY_CHARS = 1200

const MEMORY_SEED_HEADER = [
  '# Memory',
  '',
  'One line per fact, newest first. Longer notes go in memory/<topic>.md.',
  ''
].join('\n')

const MERGE_LOG_HEADER = [
  '# Teto 合并压缩与记忆合流流水',
  '',
  '记录 Teto 执行任务合并前置压缩、大/小任务记忆提纯与 L2 同步流水（最新在前）。',
  ''
].join('\n')

const TETO_AUTO_FACT_PREFIX_RE = /^\[(合流定论|合并压缩)\]\s*「([^」]+)」/

let logWriteQueue: Promise<void> = Promise.resolve()

function enqueueLogWrite<T>(work: () => Promise<T>): Promise<T> {
  const next = logWriteQueue.then(work, work)
  logWriteQueue = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export function cleanTetoInline(raw: string | null | undefined, maxLen: number): string {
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

function normalizeTopicKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s，。、；：,.!?;:「」"'()（）[\]]+/g, '')
    .trim()
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, content, 'utf8')
  await rename(tmpPath, filePath)
}

export function findTetoBot(runtime?: OrcaRuntimeService): Bot | null {
  const state = orchestrationBoardStore.peekState()
  if (state) {
    return resolveBoundRoleBot(runtime, state, 'memory')
  }
  const list = runtime?.bots?.list?.() ?? []
  return list.find((bot) => bot.name.trim().toLowerCase() === 'teto') ?? null
}

function shouldSkipUnboundTetoDiskWrite(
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
  return resolveBoundRoleBot(runtime, state, 'memory') === null
}

export function resolveTetoHomeDir(runtime?: OrcaRuntimeService, overrideDir?: string): string {
  if (overrideDir) {
    return overrideDir
  }
  const root = botsRootFolder()
  const teto = findTetoBot(runtime)
  return teto ? botHomeFolder(teto, root) : join(root, 'teto')
}

export type TetoDurableFactInput = {
  kind: 'distill' | 'merge_compress'
  topic: string
  summary: string
  at?: number
}

export function formatTetoMemoryFact(input: TetoDurableFactInput): string | null {
  const topic = cleanTetoInline(input.topic, 36)
  const summary = cleanTetoInline(input.summary, 110)
  if (!topic || !summary) {
    return null
  }
  const tag = input.kind === 'merge_compress' ? '合并压缩' : '合流定论'
  return `[${tag}] 「${topic}」${summary}`
}

/**
 * Pure update for Teto's MEMORY.md: prepends the newest durable merge/distill fact,
 * deduplicates older auto-generated rows for the same topic, and caps auto rows so
 * owner-authored facts remain untouched.
 */
export function upsertTetoMemoryText(existingText: string, input: TetoDurableFactInput): string {
  const factText = formatTetoMemoryFact(input)
  if (!factText) {
    return existingText
  }
  const base = existingText.trim() ? existingText : MEMORY_SEED_HEADER
  const topicKey = normalizeTopicKey(cleanTetoInline(input.topic, 36))
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const lines = base.split(/\r?\n/)
  const parsedFacts = parseBotMemoryFacts(base)
  const dropIndices = new Set<number>()
  let autoCount = 0

  for (const fact of parsedFacts) {
    const match = TETO_AUTO_FACT_PREFIX_RE.exec(fact.text)
    if (!match) {
      continue
    }
    const existingKey = normalizeTopicKey(match[2] ?? '')
    if (existingKey && existingKey === topicKey) {
      dropIndices.add(fact.line)
      continue
    }
    autoCount += 1
    if (autoCount >= MAX_TETO_AUTO_FACTS) {
      dropIndices.add(fact.line)
    }
  }

  const pruned =
    dropIndices.size > 0 ? lines.filter((_line, index) => !dropIndices.has(index)).join(eol) : base
  const date = botMemoryDate(new Date(input.at ?? Date.now()))
  return addBotMemoryFact(pruned, factText, date)
}

export async function readTetoMemoryHints(options?: {
  runtime?: OrcaRuntimeService
  homeDir?: string
}): Promise<string[]> {
  if (shouldSkipUnboundTetoDiskWrite(options?.runtime, options?.homeDir)) {
    return []
  }
  const homeDir = resolveTetoHomeDir(options?.runtime, options?.homeDir)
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
  const ranked = [...facts].sort((a, b) => {
    const score = (text: string) =>
      text.startsWith('[合流定论]') ? 0 : text.startsWith('[合并压缩]') ? 1 : 2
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

export function formatTetoMemoryPromptBlock(hints: readonly string[]): string | null {
  if (hints.length === 0) {
    return null
  }
  return [
    '--- Teto 历史沉淀记忆（优先继承已确认口径并避免重复保留已过时条目）---',
    ...hints.map((line) => `- ${line}`)
  ].join('\n')
}

export async function appendTetoMergeLog(
  entryLine: string,
  options?: { runtime?: OrcaRuntimeService; homeDir?: string; at?: number }
): Promise<string> {
  if (shouldSkipUnboundTetoDiskWrite(options?.runtime, options?.homeDir)) {
    return ''
  }
  const homeDir = resolveTetoHomeDir(options?.runtime, options?.homeDir)
  const memoryDir = join(homeDir, 'memory')
  const logPath = join(memoryDir, 'merge-log.md')
  const stamp = formatLocalStamp(options?.at ?? Date.now())
  const formattedLine = `- ${stamp} | ${cleanTetoInline(entryLine, 260)}`

  await enqueueLogWrite(async () => {
    await mkdir(memoryDir, { recursive: true })
    const existing = await readFile(logPath, 'utf8').catch(() => '')
    const existingBullets = existing
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith('- '))
    const nextBullets = [formattedLine, ...existingBullets].slice(0, MAX_MERGE_LOG_ENTRIES)
    const content = `${MERGE_LOG_HEADER}${nextBullets.join('\n')}\n`
    await atomicWriteFile(logPath, content)
  })
  return logPath
}

export async function ensureTetoHomeSession(
  runtime: OrcaRuntimeService | undefined,
  teto: Bot
): Promise<string | null> {
  if (!runtime?.bots?.enabled()) {
    return null
  }
  try {
    return await runtimeBotChats(runtime).ensure(teto.id, 'owner')
  } catch {
    return teto.chatSessionId ?? null
  }
}

export async function recordTetoDurableMemory(
  input: TetoDurableFactInput,
  options?: { runtime?: OrcaRuntimeService; homeDir?: string }
): Promise<boolean> {
  if (shouldSkipUnboundTetoDiskWrite(options?.runtime, options?.homeDir)) {
    return false
  }
  const factText = formatTetoMemoryFact(input)
  if (!factText) {
    return false
  }
  const homeDir = resolveTetoHomeDir(options?.runtime, options?.homeDir)
  const teto = findTetoBot(options?.runtime)

  if (options?.runtime?.bots && teto && !options.homeDir) {
    try {
      const sessionId = (await ensureTetoHomeSession(options.runtime, teto)) ?? `teto:${teto.id}`
      await options.runtime.bots.memory.change(
        teto.id,
        homeDir,
        { kind: 'bot', sessionId },
        (file) => botMemoryChange(file, upsertTetoMemoryText(file, input))
      )
      return true
    } catch (error) {
      console.warn('[teto] BotMemoryRecord write failed, falling back to file write', error)
    }
  }

  await enqueueLogWrite(async () => {
    await mkdir(homeDir, { recursive: true })
    const memPath = join(homeDir, 'MEMORY.md')
    const current = await readFile(memPath, 'utf8').catch(() => MEMORY_SEED_HEADER)
    const next = upsertTetoMemoryText(current, input)
    if (next !== current) {
      await atomicWriteFile(memPath, next)
    }
  })
  return true
}
