import type {
  BigTaskItem,
  GumiSubtaskAssembleResult,
  OrchestrationBoardState,
  RequirementSeedResult
} from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  recordGumiRequirementSeed,
  recordGumiSubtaskAssemble
} from './orchestration-board-gumi-activity'
import { invokeGumiJsonCli } from './orchestration-board-gumi-cli'
import { formatGumiMemoryPromptBlock, readGumiMemoryHints } from './orchestration-board-gumi-memory'
import { deriveConciseRequirementSeed } from './orchestration-board-handoff'
import { pickStagingClassifierModels } from './orchestration-board-staging-classify-llm'

const GUMI_ASSEMBLE_TIMEOUT_MS = 10_000

const REQUIREMENT_SEED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    requirementName: { type: 'string' },
    bigTaskTitle: { type: 'string' },
    subtaskTitle: { type: 'string' },
    summary: { type: 'string' }
  },
  required: ['requirementName', 'bigTaskTitle', 'subtaskTitle', 'summary']
}

const SUBTASK_ASSEMBLE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    acceptanceHint: { type: 'string' }
  },
  required: ['title', 'summary', 'acceptanceHint']
}

function sanitizeInlineText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') {
    return ''
  }
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/@_user_\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

function extractJsonBlock(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const parsed = JSON.parse(jsonText) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function shouldUseGumiForSeed(rawContext: string): boolean {
  const text = rawContext.trim()
  if (!text) {
    return false
  }
  return text.length > 24 || text.includes('\n') || /https?:\/\/|<[a-z/]+>|@_user_\d+/i.test(text)
}

export function shouldUseGumiForSubtask(rawTitle: string, rawNotes: string): boolean {
  const title = rawTitle.trim()
  const notes = rawNotes.trim()
  const combined = `${title} ${notes}`
  return (
    title.length > 24 ||
    notes.length >= 80 ||
    notes.includes('\n') ||
    /<[a-z/]+>|@_user_\d+|https?:\/\//i.test(combined)
  )
}

export function parseGumiRequirementSeedJson(raw: string): RequirementSeedResult | null {
  const parsed = extractJsonBlock(raw)
  if (!parsed) {
    return null
  }
  const requirementName = sanitizeInlineText(parsed.requirementName, 14)
  const bigTaskTitle = sanitizeInlineText(parsed.bigTaskTitle, 14)
  const subtaskTitle = sanitizeInlineText(parsed.subtaskTitle, 26)
  const summary = sanitizeInlineText(parsed.summary, 160)
  if (!requirementName || !bigTaskTitle || !subtaskTitle) {
    return null
  }
  return {
    requirementName,
    bigTaskTitle,
    subtaskTitle,
    summary: summary || null,
    assembledBy: 'gumi'
  }
}

export function parseGumiSubtaskAssembleJson(
  raw: string,
  fallbackTitle: string,
  rawNotes: string
): GumiSubtaskAssembleResult | null {
  const parsed = extractJsonBlock(raw)
  if (!parsed) {
    return null
  }
  const title = sanitizeInlineText(parsed.title, 26) || fallbackTitle.trim().slice(0, 26)
  const summary = sanitizeInlineText(parsed.summary, 140)
  const acceptanceHint = sanitizeInlineText(parsed.acceptanceHint, 100)
  if (!title) {
    return null
  }
  const headerLines = [
    ...(summary ? [`[GUMI 装配摘要] ${summary}`] : []),
    ...(acceptanceHint ? [`[验收焦点] ${acceptanceHint}`] : [])
  ]
  const trimmedRaw = rawNotes.trim()
  const notes =
    headerLines.length > 0
      ? [headerLines.join('\n'), trimmedRaw].filter(Boolean).join('\n\n')
      : trimmedRaw
  return {
    title,
    notes,
    summary: summary || null,
    assembledBy: 'gumi'
  }
}

type GumiAssembleOptions = {
  timeoutMs?: number
  runtime?: OrcaRuntimeService
  gumiHomeDir?: string
  gumiMemoryHints?: readonly string[]
  runLlm?: (prompt: string) => Promise<string | null>
}

async function resolveGumiHints(options?: GumiAssembleOptions): Promise<{
  shouldPersist: boolean
  memoryHints: readonly string[]
}> {
  const shouldPersist = !options?.runLlm || Boolean(options?.runtime || options?.gumiHomeDir)
  const memoryHints =
    options?.gumiMemoryHints ??
    (shouldPersist
      ? await readGumiMemoryHints({ runtime: options?.runtime, homeDir: options?.gumiHomeDir })
      : [])
  return { shouldPersist, memoryHints }
}

async function executeGumiAssemble<T>(
  state: OrchestrationBoardState,
  prompt: string,
  schema: Record<string, unknown>,
  parse: (raw: string) => T | null,
  fallback: T,
  options?: GumiAssembleOptions
): Promise<T> {
  if (options?.runLlm) {
    const raw = await options.runLlm(prompt).catch(() => null)
    return (raw && parse(raw)) || fallback
  }
  const timeoutMs = options?.timeoutMs ?? GUMI_ASSEMBLE_TIMEOUT_MS
  for (const candidate of pickStagingClassifierModels(state)) {
    const res = await invokeGumiJsonCli({ ...candidate, schema, prompt, timeoutMs })
    const parsed = res.ok ? parse(res.raw) : null
    if (parsed) {
      return parsed
    }
  }
  return fallback
}

export async function assembleRequirementSeedWithGumi(
  state: OrchestrationBoardState,
  rawContext: string,
  options?: GumiAssembleOptions
): Promise<RequirementSeedResult> {
  const fallback = {
    ...deriveConciseRequirementSeed(rawContext),
    summary: null,
    assembledBy: 'rule' as const
  }
  if (!shouldUseGumiForSeed(rawContext)) {
    return fallback
  }
  const { shouldPersist, memoryHints } = await resolveGumiHints(options)
  const memoryBlock = formatGumiMemoryPromptBlock(memoryHints)
  const prompt = [
    '你是 Orca 编排体系的 03 号收件分拣与任务装配官 GUMI。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '任务：从下方原始 PRD/群聊/报错上下文中，提炼简洁明了的初始需求骨架。',
    '规则：',
    '1. requirementName：<=10 字的中文短名，直指业务主题（如「地点清单Tab」「多POI锚点」）。',
    '2. bigTaskTitle：<=10 字的首个大任务泳道名（如「接口与校验」「缺陷排查修复」「离线数据治理」）。',
    '3. subtaskTitle：<=22 字的首个可执行小任务标题，绝不截断半句、不含 HTML/URL/mention。',
    '4. summary：<=120 字的核心诉求与已知约束摘要。',
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 原始输入 ---\n${rawContext.trim().slice(0, 2400)}`
  ].join('\n\n')
  const result = await executeGumiAssemble(
    state,
    prompt,
    REQUIREMENT_SEED_SCHEMA,
    parseGumiRequirementSeedJson,
    fallback,
    options
  )
  if (shouldPersist && result.assembledBy === 'gumi') {
    await recordGumiRequirementSeed({
      rawContext,
      result,
      runtime: options?.runtime,
      homeDir: options?.gumiHomeDir
    }).catch(() => undefined)
  }
  return result
}

export function buildGumiSubtaskAssemblePrompt(
  bigTask: BigTaskItem,
  requirementName: string,
  input: { rawTitle: string; rawNotes: string },
  gumiMemoryHints: readonly string[] = []
): string {
  const factsBlock =
    bigTask.pinnedFacts.length > 0
      ? bigTask.pinnedFacts
          .slice(0, 6)
          .map((fact) => `- ${fact}`)
          .join('\n')
      : '- 暂无置顶定论'
  const memoryBlock = formatGumiMemoryPromptBlock(gumiMemoryHints)
  return [
    '你是 Orca 编排体系的 03 号收件分拣与任务装配官 GUMI。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '任务：结合所属大任务的置顶定论，把用户拖入/输入的零散待办整理成一条规范可执行的小任务。',
    '规则：',
    '1. title：<=22 字的完整中文动作短标题（动词开头优先，如「排查…」「修复…」「补齐…」「验证…」），禁止截断半句或保留 HTML/mention。',
    '2. summary：<=110 字提炼核心目标、上下文和已明确边界，剔除寒暄噪音。',
    '3. acceptanceHint：<=80 字给出 1 句清晰验收标准或优先核验点；信息不足时填简短核对动作。',
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 所属需求与大任务 ---\n需求: ${requirementName}\n大任务: ${bigTask.title}\n置顶定论:\n${factsBlock}`,
    `--- 待装配内容 ---\n原始标题: ${input.rawTitle}\n原始正文:\n${input.rawNotes.slice(0, 2400)}`
  ].join('\n\n')
}

export async function assembleSubtaskForBigTaskWithGumi(
  state: OrchestrationBoardState,
  input: { bigTaskId: string; rawTitle: string; rawNotes: string },
  options?: GumiAssembleOptions
): Promise<GumiSubtaskAssembleResult> {
  const fallbackTitle = sanitizeInlineText(input.rawTitle, 28) || '新小任务'
  const fallback: GumiSubtaskAssembleResult = {
    title: fallbackTitle,
    notes: input.rawNotes.trim(),
    summary: null,
    assembledBy: 'rule'
  }
  const bigTask = state.bigTasks.find((bt) => bt.id === input.bigTaskId)
  if (!bigTask || !shouldUseGumiForSubtask(input.rawTitle, input.rawNotes)) {
    return fallback
  }
  const reqName =
    state.requirements.find((req) => req.id === bigTask.requirementId)?.name ?? '当前需求'
  const { shouldPersist, memoryHints } = await resolveGumiHints(options)
  const prompt = buildGumiSubtaskAssemblePrompt(bigTask, reqName, input, memoryHints)
  const result = await executeGumiAssemble(
    state,
    prompt,
    SUBTASK_ASSEMBLE_SCHEMA,
    (raw) => parseGumiSubtaskAssembleJson(raw, fallbackTitle, input.rawNotes),
    fallback,
    options
  )
  if (shouldPersist && result.assembledBy === 'gumi') {
    await recordGumiSubtaskAssemble({
      requirementName: reqName,
      bigTaskTitle: bigTask.title,
      rawTitle: input.rawTitle,
      result,
      runtime: options?.runtime,
      homeDir: options?.gumiHomeDir
    }).catch(() => undefined)
  }
  return result
}
