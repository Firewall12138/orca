import { runProcess } from '@orca/process-host'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  GumiPreTriageHint,
  OrchestrationBoardState
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  ensureBoardRoutingProfiles,
  normalizeRoutingCompact
} from '../../shared/orchestration-board/orchestration-routing-profile'
import { formatAvailableEngineCatalogHint } from '../../shared/orchestration-board/orchestration-engine-resolver'
import { recallTopRoutingCandidates } from '../../shared/orchestration-board/orchestration-routing-recall'
import {
  parseStrongTriageJson,
  TRIAGE_JSON_SCHEMA,
  type StrongTriageDecision
} from './orchestration-board-triage-schema'

export type { StrongTriageAction, StrongTriageDecision } from './orchestration-board-triage-schema'

export const TRIAGE_AUTO_CONFIDENCE_THRESHOLD = 0.75
const TRIAGE_TIMEOUT_MS = 18_000

type StrongTriagePromptInput = {
  title: string
  body: string
  preferredRequirementId?: string | null
  gumiHint?: GumiPreTriageHint | null
  now?: number
}

function resolveCliCandidates(name: 'traecli' | 'codex'): string[] {
  const ext = process.platform === 'win32' ? '.exe' : ''
  return [name, join(homedir(), '.local', 'bin', `${name}${ext}`)]
}

function pickStrongTriageModel(state: OrchestrationBoardState): {
  cli: 'traecli' | 'codex'
  model: string
} {
  const miku = state.vocaloidRoster.find((bot) => bot.name.trim().toLowerCase() === 'miku')
  if (miku?.defaultEngine.agent === 'trae' && miku.defaultEngine.model.trim()) {
    return { cli: 'traecli', model: miku.defaultEngine.model.trim() }
  }
  const traeCat = state.agentCatalog.find((a) => a.id === 'trae' && a.available)
  if (traeCat) {
    const preferred =
      traeCat.models.find((m) => /glm-5\.4|gpt-6\.2/i.test(m.id)) ?? traeCat.models[0]
    if (preferred?.id) {
      return { cli: 'traecli', model: preferred.id }
    }
  }
  const codexCat = state.agentCatalog.find((a) => a.id === 'codex' && a.available)
  const codexModel =
    codexCat?.models.find((m) => /gemini-4-neon|gpt-6\.2/i.test(m.id))?.id ?? 'llmbox/gemini-4-neon'
  return { cli: 'codex', model: codexModel }
}

function buildCandidateShortlist(
  state: OrchestrationBoardState,
  input: StrongTriagePromptInput & { now: number }
): { reqBlock: string; subtaskBlock: string } {
  const compactQuery = normalizeRoutingCompact(`${input.title} ${input.body}`)
  const mentionedReqIds = new Set<string>()
  if (input.preferredRequirementId) {
    mentionedReqIds.add(input.preferredRequirementId)
  }
  if (input.gumiHint?.requirementId) {
    mentionedReqIds.add(input.gumiHint.requirementId)
  }
  for (const req of state.requirements) {
    const labels = [req.name, req.branch ?? '', req.repoName ?? '']
      .map(normalizeRoutingCompact)
      .filter((label) => label.length >= 4)
    if (labels.some((label) => compactQuery.includes(label))) {
      mentionedReqIds.add(req.id)
    }
  }

  const reqLines = state.requirements.map((req) => {
    const bts = state.bigTasks
      .filter((bt) => bt.requirementId === req.id)
      .sort((a, b) => a.order - b.order)
      .map((bt) => {
        const btSubs = state.subtasks.filter((sub) => sub.bigTaskId === bt.id)
        const sample = btSubs
          .slice(-2)
          .map((sub) => `#${sub.seq}${sub.title.slice(0, 14)}`)
          .join('/')
        const tags = bt.routingProfile?.domainTags.slice(0, 5).join('/') || ''
        const placeholder = bt.title === '主链路开发' && btSubs.length === 0 ? ',空占位' : ''
        return `${bt.title}[btId=${bt.id},subs=${btSubs.length}${placeholder}${tags ? `,tags=${tags}` : ''}${sample ? `,例:${sample}` : ''}]`
      })
    return `- ${req.name}[reqId=${req.id}] (branch=${req.branch ?? '-'}, 大任务数=${bts.length}/10) -> ${bts.join('；') || '无'}`
  })

  const topRecalled = recallTopRoutingCandidates(state, input, 14)
  const includedIds = new Set(topRecalled.map((c) => c.subtask.id))
  const extraFromMentioned = state.subtasks.filter(
    (sub) =>
      sub.status !== 'done' &&
      !sub.ephemeral &&
      mentionedReqIds.has(sub.requirementId) &&
      !includedIds.has(sub.id)
  )
  const reqById = new Map(state.requirements.map((r) => [r.id, r]))
  const btById = new Map(state.bigTasks.map((b) => [b.id, b]))
  const combinedSubtasks = [
    ...topRecalled.map((c) => c.subtask),
    ...extraFromMentioned.slice(0, 12)
  ].slice(0, 22)

  const subLines = combinedSubtasks.map((sub) => {
    const req = reqById.get(sub.requirementId)
    const bt = btById.get(sub.bigTaskId)
    const p = sub.routingProfile
    const tags = p?.domainTags.slice(0, 5).join('/') || ''
    const aliases = p?.entityAliases.slice(0, 4).join('/') || ''
    const neg = p?.negativeTags.slice(0, 4).join('/') || ''
    const scope = p?.scopeSummary || sub.title
    const diffHint = sub.diffStat
      ? sub.diffStat
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join('; ')
          .slice(0, 80)
      : ''
    const noteExcerpt = sub.notes.replace(/\s+/g, ' ').trim().slice(0, 72)
    return `- [subId=${sub.id}] #${sub.seq} [${sub.status}] (${req?.name ?? '-'} / ${bt?.title ?? '-'}) 标题:${sub.title} | 边界:${scope}${noteExcerpt ? ` | 摘要:${noteExcerpt}` : ''}${diffHint ? ` | 改动:${diffHint}` : ''}${tags ? ` | tags:${tags}` : ''}${aliases ? ` | 实体:${aliases}` : ''}${neg ? ` | 排除:${neg}` : ''}`
  })

  return {
    reqBlock: reqLines.join('\n') || '- 暂无需求',
    subtaskBlock: subLines.join('\n') || '- 暂无未关闭小任务'
  }
}

export function buildStrongTriagePrompt(
  rawState: OrchestrationBoardState,
  input: StrongTriagePromptInput
): string {
  const now = input.now ?? Date.now()
  const state = ensureBoardRoutingProfiles(rawState, now)
  const { reqBlock, subtaskBlock } = buildCandidateShortlist(state, { ...input, now })
  const hintLine = input.gumiHint
    ? `GUMI预分流参考（仅供参考，以你最终裁决为准）: 建议需求=${input.gumiHint.requirementName}[reqId=${input.gumiHint.requirementId}] 置信度=${input.gumiHint.confidence.toFixed(2)} 理由=${input.gumiHint.reason}${input.gumiHint.summary ? ` | 摘要=${input.gumiHint.summary}` : ''}\n`
    : ''
  const engineCatalogBlock = formatAvailableEngineCatalogHint(state)
  return [
    '你是多需求编排看板的严格 JSON 路由器。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '三层领域模型：需求(Requirement)=Worktree代码分支隔离；大任务(BigTask)=共享热对话上下文与置顶事实的独立并行泳道（单需求可自然演进至最多 10 条独立主题泳道）；小任务(Subtask)=单次可验收的原子交付或排查闭环。',
    '裁决规则：',
    '1. 区分「被操作对象」和「执行归属」：例如“处理 placetab 的任务状态不对，交给 orca 自进化”，Orca-自进化 才是执行归属。',
    '2. 同验收闭环精准收敛（append_subtask）：仅当新输入与某未关闭小任务属于同一 PR/接口/缺陷的追问、日志截图补充、QA 打回返工、或修改同一批核心文件与同一校验链路时，选 append_subtask（命中“排除”词严禁并入）。',
    '3. 独立职责新开会话（create_subtask）：每个独立小任务拥有独立原生会话以防上下文污染！若与现有小任务改不同模块/不同功能点、或可独立验收上线（如“profile API 实验拦截”vs“创建列表改用系统通用Emoji”），哪怕同属一个大任务也必须选 create_subtask 归入该 bigTaskId，绝不为省对话硬塞进无关任务。',
    '4. 跨领域新建并行泳道（create_big_task）：归属明确需求，但与该需求下现有大任务主题/代码域明显不同（混塞会污染热对话上下文或造成无意义串行排队），或当前需求仅有「主链路开发(空占位)」时，选 create_big_task（单需求大任务数<=10），填 requirementId、newBigTaskTitle（<=12字清晰主题名）、newBigTaskTopology（dag/triage_pipeline/iterative_pool）及首期小任务 title。',
    '5. 一次性问答/测试（ephemeral_query）归入最近大任务；缺少线索或多需求真冲突时选 escalate_miku（confidence < 0.7）。',
    '6. 模型与引擎遵循（engine）：若用户明确指定了 Agent/模型/思考深度（如“使用 codex 的 gemini 4 neon high”），必须从下方可选引擎清单中选精确 agent/model/effort 填入 engine 字段；未明确指定则填 null。',
    ...(engineCatalogBlock ? [`--- 可选执行引擎与模型 ---\n${engineCatalogBlock}`] : []),
    `--- 可选需求与大任务 ---\n${reqBlock}`,
    `--- 候选未关闭小任务（附隐式路由标签）---\n${subtaskBlock}`,
    `--- 本次用户输入 ---\n${input.preferredRequirementId ? `已指定需求ID: ${input.preferredRequirementId}\n` : ''}${hintLine}标题参考: ${input.title}\n正文:\n${input.body}`
  ].join('\n\n')
}

async function invokeSingleShotCli(input: {
  cli: 'traecli' | 'codex'
  model: string
  prompt: string
  timeoutMs: number
}): Promise<{ ok: boolean; raw: string; error?: string }> {
  const tempDir = await mkdtemp(join(tmpdir(), 'orca-triage-'))
  const schemaPath = join(tempDir, 'schema.json')
  const outputPath = join(tempDir, 'out.json')
  try {
    await writeFile(schemaPath, JSON.stringify(TRIAGE_JSON_SCHEMA), 'utf8')
    const args = [
      'exec',
      '-C',
      tempDir,
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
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
    let lastError = 'CLI unavailable'
    for (const bin of resolveCliCandidates(input.cli)) {
      try {
        const res = await runProcess({
          program: bin,
          args,
          cwd: tempDir,
          timeoutMs: input.timeoutMs
        })
        if (res.code !== 0) {
          lastError = (res.stderr || res.stdout || `exit ${res.code}`).trim().slice(0, 240)
          continue
        }
        const raw = await readFile(outputPath, 'utf8').catch(() => res.stdout)
        return { ok: true, raw }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
    }
    return { ok: false, raw: '', error: lastError }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function runStrongSingleShotTriage(input: {
  state: OrchestrationBoardState
  title: string
  body: string
  preferredRequirementId?: string | null
  gumiHint?: GumiPreTriageHint | null
  now?: number
  timeoutMs?: number
}): Promise<StrongTriageDecision | null> {
  const prompt = buildStrongTriagePrompt(input.state, input)
  const primary = pickStrongTriageModel(input.state)
  const first = await invokeSingleShotCli({
    cli: primary.cli,
    model: primary.model,
    prompt,
    timeoutMs: input.timeoutMs ?? TRIAGE_TIMEOUT_MS
  })
  if (first.ok) {
    const parsed = parseStrongTriageJson(first.raw)
    if (parsed) {
      return parsed
    }
  }
  return null
}
