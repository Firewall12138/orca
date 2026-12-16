import { runProcess } from '@orca/process-host'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  OrchestrationBoardState,
  RequirementItem,
  StagingCard,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import { suggestRequirementForText } from '../../shared/orchestration-board/orchestration-miku-router'
import { ensureBoardRoutingProfiles } from '../../shared/orchestration-board/orchestration-routing-profile'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { formatGumiMemoryPromptBlock, readGumiMemoryHints } from './orchestration-board-gumi-memory'

export const STAGING_RULE_SHORTCIRCUIT_CONFIDENCE = 0.9
const STAGING_MIN_LLM_CONFIDENCE = 0.55
const STAGING_CLASSIFY_TIMEOUT_MS = 20_000

export type StagingClassificationResult = {
  suggestion: StagingSuggestion | null
  cleanTitle: string | null
  summary: string | null
}

const STAGING_CLASSIFY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    matched: { type: 'boolean' },
    requirementId: { type: ['string', 'null'] },
    confidence: { type: 'number' },
    cleanTitle: { type: 'string' },
    summary: { type: 'string' },
    reason: { type: 'string' }
  },
  required: ['matched', 'requirementId', 'confidence', 'cleanTitle', 'summary', 'reason']
}

type CliCandidate = { cli: 'traecli' | 'codex'; model: string }

function resolveCliCandidates(name: 'traecli' | 'codex'): string[] {
  const ext = process.platform === 'win32' ? '.exe' : ''
  return [name, join(homedir(), '.local', 'bin', `${name}${ext}`)]
}

export function pickStagingClassifierModels(state: OrchestrationBoardState): CliCandidate[] {
  const out: CliCandidate[] = []
  const push = (cli: 'traecli' | 'codex', model: string | undefined) => {
    const trimmed = model?.trim()
    if (!trimmed || out.some((item) => item.cli === cli && item.model === trimmed)) {
      return
    }
    out.push({ cli, model: trimmed })
  }
  const gumi = state.vocaloidRoster.find((b) => b.role === 'intake')
  const miku = state.vocaloidRoster.find((b) => b.name.trim().toLowerCase() === 'miku')
  // Honor GUMI's configured fast model first; fall back to Miku only if GUMI fails.
  for (const bot of [gumi, miku]) {
    if (bot?.defaultEngine.agent === 'trae') {
      push('traecli', bot.defaultEngine.model)
    } else if (bot?.defaultEngine.agent === 'codex') {
      push('codex', bot.defaultEngine.model)
    }
  }
  const traeCat = state.agentCatalog.find((a) => a.id === 'trae' && a.available)
  const preferredTrae =
    traeCat?.models.find((m) => /glm-5\.4|deepseek-v4\.1-flash|gpt-6\.2/i.test(m.id)) ??
    traeCat?.models[0]
  push('traecli', preferredTrae?.id)
  const codexCat = state.agentCatalog.find((a) => a.id === 'codex' && a.available)
  const preferredCodex =
    codexCat?.models.find((m) => /gemini-4-neon|gpt-6\.2/i.test(m.id)) ?? codexCat?.models[0]
  push('codex', preferredCodex?.id ?? 'llmbox/gemini-4-neon')
  return out.slice(0, 2)
}

export function buildStagingClassifyPrompt(
  rawState: OrchestrationBoardState,
  card: Pick<StagingCard, 'title' | 'body'>,
  gumiMemoryHints: readonly string[] = []
): string {
  const state = ensureBoardRoutingProfiles(rawState, Date.now())
  const reqLines = state.requirements.map((req) => {
    const bigTasks = state.bigTasks
      .filter((bt) => bt.requirementId === req.id)
      .sort((a, b) => a.order - b.order)
      .slice(0, 6)
      .map((bt) => {
        const tags = bt.routingProfile?.domainTags.slice(0, 5).join('/') ?? ''
        const facts = bt.pinnedFacts.slice(0, 2).join('；').slice(0, 120)
        return `${bt.title}${tags ? `[${tags}]` : ''}${facts ? `(${facts})` : ''}`
      })
    const recentSubs = state.subtasks
      .filter((sub) => sub.requirementId === req.id && !sub.ephemeral)
      .slice(0, 5)
      .map((sub) => sub.title)
    const constraints = req.constraints.slice(0, 3).join('；').slice(0, 160)
    return [
      `- reqId=${req.id} | 名称=${req.name} | 分支=${req.branch ?? '-'} | 仓库=${req.repoName ?? '-'}`,
      bigTasks.length > 0 ? `  大任务: ${bigTasks.join('；')}` : '',
      recentSubs.length > 0 ? `  已有任务: ${recentSubs.join('；')}` : '',
      constraints ? `  约束: ${constraints}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  })

  const memoryBlock = formatGumiMemoryPromptBlock(gumiMemoryHints)
  return [
    '你是 Miku 的前台预处理助手 GUMI。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '任务：1) 预分流判断下方待办卡片归属哪个已有需求（只给建议，不执行）；2) 清洗飞书转发/群聊噪音（如 <p>、@_user_1、寒暄废话），提炼干净的短标题与 1-2 句核心摘要供后续 Miku 调度参考。',
    '语义匹配规则：',
    '1. 主动做中英文与业务术语跨语言语义对齐（例如：多地点投稿/多POI锚点/单多地点打分 <-> feature-ttls-poi-multi-location 或 multi-poi-opt；个人页地点清单Tab <-> place-tab；收件箱信号 <-> signal-inbox-opt；Orca看板/浮窗/飞书接单/Bot <-> Orca-自进化）。',
    '2. 同仓库存在多个分支需求时，优先匹配语义最具体的特性分支，不要笼统归入同名基座仓库需求（例如已有 multi-location 具体分支时不归入泛化主仓）。',
    '3. 若待办内容与所有需求都明显无关，或信息过于模糊无法判断，返回 matched=false, requirementId=null, confidence<0.5。',
    '4. cleanTitle 用 <=22 字的完整中文概括核心事项（绝不截断半句、不含 HTML/mention）；summary 用 <=85 字提炼核心诉求、约束或关键结论；reason 用 <=25 字说明需求匹配依据。',
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 已有需求清单 ---\n${reqLines.join('\n') || '- 暂无需求'}`,
    `--- 待分拣卡片 ---\n标题: ${card.title}\n正文:\n${card.body.slice(0, 2400)}`
  ].join('\n\n')
}

export function parseStagingClassifyResultJson(
  raw: string,
  requirements: readonly RequirementItem[]
): StagingClassificationResult | null {
  const trimmed = raw.trim()
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    const cleanTitle =
      typeof parsed.cleanTitle === 'string' && parsed.cleanTitle.trim()
        ? parsed.cleanTitle
            .replace(/<[^>]+>/g, '')
            .trim()
            .slice(0, 28)
        : null
    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary
            .replace(/<[^>]+>/g, '')
            .trim()
            .slice(0, 120)
        : null
    let suggestion: StagingSuggestion | null = null
    if (parsed.matched === true && typeof parsed.requirementId === 'string') {
      const target = requirements.find((req) => req.id === parsed.requirementId)
      const confidence =
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? Math.max(0, Math.min(1, parsed.confidence))
          : 0
      if (target && confidence >= STAGING_MIN_LLM_CONFIDENCE) {
        const reason =
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim().slice(0, 80)
            : `GUMI 语义匹配需求「${target.name}」`
        suggestion = { requirementId: target.id, requirementName: target.name, confidence, reason }
      }
    }
    return { suggestion, cleanTitle, summary }
  } catch {
    return null
  }
}

export function parseStagingClassifyJson(
  raw: string,
  requirements: readonly RequirementItem[]
): StagingSuggestion | null {
  return parseStagingClassifyResultJson(raw, requirements)?.suggestion ?? null
}

async function invokeStagingCli(input: {
  cli: 'traecli' | 'codex'
  model: string
  prompt: string
  timeoutMs: number
}): Promise<{ ok: boolean; raw: string }> {
  const tempDir = await mkdtemp(join(tmpdir(), 'orca-staging-classify-'))
  const schemaPath = join(tempDir, 'schema.json')
  const outputPath = join(tempDir, 'out.json')
  try {
    await writeFile(schemaPath, JSON.stringify(STAGING_CLASSIFY_SCHEMA), 'utf8')
    const args = [
      'exec',
      '-C',
      tempDir,
      '--ephemeral',
      '--skip-git-repo-check',
      ...(input.cli === 'traecli' ? ['--ignore-user-config', '--ignore-rules'] : []),
      '-s',
      'read-only',
      '-c',
      'model_reasoning_effort=low',
      '-m',
      input.model,
      '--output-schema',
      schemaPath,
      '-o',
      outputPath,
      input.prompt
    ]
    for (const bin of resolveCliCandidates(input.cli)) {
      try {
        const res = await runProcess({
          program: bin,
          args,
          cwd: tempDir,
          timeoutMs: input.timeoutMs
        })
        if (res.code !== 0) {
          continue
        }
        const raw = await readFile(outputPath, 'utf8').catch(() => res.stdout)
        return { ok: true, raw }
      } catch {
        // Try next binary candidate.
      }
    }
    return { ok: false, raw: '' }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

function needsTextCleaning(card: Pick<StagingCard, 'title' | 'body'>): boolean {
  return (
    card.body.length > 120 ||
    card.body.includes('\n') ||
    /<[a-z/]+>|@_user_\d+/i.test(`${card.title} ${card.body}`)
  )
}

type StagingClassifyBaseOptions = {
  timeoutMs?: number
  runtime?: OrcaRuntimeService
  gumiHomeDir?: string
  gumiMemoryHints?: readonly string[]
}

export async function classifyStagingCardFull(
  state: OrchestrationBoardState,
  card: Pick<StagingCard, 'title' | 'body'>,
  options?: StagingClassifyBaseOptions & {
    runLlm?: (
      state: OrchestrationBoardState,
      card: Pick<StagingCard, 'title' | 'body'>
    ) => Promise<StagingClassificationResult | null>
  }
): Promise<StagingClassificationResult> {
  if (state.requirements.length === 0) {
    return { suggestion: null, cleanTitle: null, summary: null }
  }
  const fastMatch = suggestRequirementForText(card, state.requirements)
  if (
    fastMatch &&
    fastMatch.confidence >= STAGING_RULE_SHORTCIRCUIT_CONFIDENCE &&
    !needsTextCleaning(card)
  ) {
    return { suggestion: fastMatch, cleanTitle: null, summary: null }
  }
  if (options?.runLlm) {
    const res = await options.runLlm(state, card).catch(() => null)
    return {
      suggestion: res?.suggestion ?? fastMatch,
      cleanTitle: res?.cleanTitle ?? null,
      summary: res?.summary ?? null
    }
  }
  const memoryHints =
    options?.gumiMemoryHints ??
    (await readGumiMemoryHints({ runtime: options?.runtime, homeDir: options?.gumiHomeDir }))
  const prompt = buildStagingClassifyPrompt(state, card, memoryHints)
  const timeoutMs = options?.timeoutMs ?? STAGING_CLASSIFY_TIMEOUT_MS
  for (const candidate of pickStagingClassifierModels(state)) {
    const res = await invokeStagingCli({ ...candidate, prompt, timeoutMs })
    if (res.ok) {
      const parsed = parseStagingClassifyResultJson(res.raw, state.requirements)
      if (parsed) {
        return {
          suggestion: parsed.suggestion ?? fastMatch,
          cleanTitle: parsed.cleanTitle,
          summary: parsed.summary
        }
      }
      return { suggestion: fastMatch, cleanTitle: null, summary: null }
    }
  }
  return { suggestion: fastMatch, cleanTitle: null, summary: null }
}

export async function classifyStagingCardRequirement(
  state: OrchestrationBoardState,
  card: Pick<StagingCard, 'title' | 'body'>,
  options?: StagingClassifyBaseOptions & {
    runLlm?: (
      state: OrchestrationBoardState,
      card: Pick<StagingCard, 'title' | 'body'>
    ) => Promise<StagingSuggestion | null>
  }
): Promise<StagingSuggestion | null> {
  const { runLlm, ...rest } = options ?? {}
  const res = await classifyStagingCardFull(state, card, {
    ...rest,
    runLlm: runLlm
      ? async (s, c) => ({ suggestion: await runLlm(s, c), cleanTitle: null, summary: null })
      : undefined
  })
  return res.suggestion
}
