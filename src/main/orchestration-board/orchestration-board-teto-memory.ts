import { boardPreview } from '../../shared/orchestration-board/orchestration-instructions'
import type {
  BigTaskItem,
  RequirementItem,
  TetoDistillKind,
  TetoMergeAttachmentRef,
  TetoMergeCompressRequest
} from '../../shared/orchestration-board/orchestration-board-types'
import { formatTetoMemoryPromptBlock } from './orchestration-board-teto-bot-memory'
import { TETO_KIND_LABELS } from './orchestration-board-teto-l2'
export { syncTetoDistillToL2Note } from './orchestration-board-teto-l2'

export const MAX_PINNED_FACTS = 8

export type TetoDistillParsed = {
  pinnedFacts: string[]
  l2Bullets: string[]
  summary: string
}

export type TetoMergeCompressParsed = {
  summary: string
  completedItems: string[]
  pendingItems: string[]
  needsAction: boolean
}

export const TETO_DISTILL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    pinnedFacts: { type: 'array', items: { type: 'string' } },
    l2Bullets: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' }
  },
  required: ['pinnedFacts', 'l2Bullets', 'summary']
}

export const TETO_MERGE_COMPRESS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string' },
    completedItems: { type: 'array', items: { type: 'string' } },
    pendingItems: { type: 'array', items: { type: 'string' } },
    needsAction: { type: 'boolean' }
  },
  required: ['summary', 'completedItems', 'pendingItems', 'needsAction']
}

const AUTO_MERGE_REASON_RE = /^(合并助手推荐|系统推荐|已合流至|自动合并)/

export function isSystemAutoMergeReason(reason: string | null | undefined): boolean {
  const trimmed = reason?.trim() ?? ''
  if (!trimmed) {
    return true
  }
  return AUTO_MERGE_REASON_RE.test(trimmed)
}

function cleanLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') {
    return ''
  }
  return boardPreview(raw)
    .replace(/^[-*•]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

export function dedupeTetoLines(lines: readonly string[], maxItems: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of lines) {
    const key = line.toLowerCase().replace(/[\s，。、；：,.!?;:]+/g, '')
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(line)
    if (out.length >= maxItems) {
      break
    }
  }
  return out
}

export function parseTetoDistillResultJson(raw: string): TetoDistillParsed | null {
  const trimmed = raw.trim()
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    const rawFacts = Array.isArray(parsed.pinnedFacts) ? parsed.pinnedFacts : []
    const rawBullets = Array.isArray(parsed.l2Bullets) ? parsed.l2Bullets : []
    const pinnedFacts = dedupeTetoLines(
      rawFacts.map((item) => cleanLine(item, 95)).filter(Boolean),
      MAX_PINNED_FACTS
    )
    const l2Bullets = dedupeTetoLines(
      rawBullets
        .map((item) => cleanLine(item, 140))
        .filter(Boolean)
        .map((line) =>
          /^\[(decision|constraint|pitfall|progress)\]/i.test(line) ? line : `[decision] ${line}`
        ),
      4
    )
    const summary = cleanLine(parsed.summary, 90)
    if (pinnedFacts.length === 0 && l2Bullets.length === 0 && !summary) {
      return null
    }
    return { pinnedFacts, l2Bullets, summary }
  } catch {
    return null
  }
}

export function parseTetoMergeCompressJson(raw: string): TetoMergeCompressParsed | null {
  const trimmed = raw.trim()
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>
    const summary = cleanLine(parsed.summary, 110)
    const completedItems = dedupeTetoLines(
      (Array.isArray(parsed.completedItems) ? parsed.completedItems : [])
        .map((item) => cleanLine(item, 80))
        .filter(Boolean),
      3
    )
    const pendingItems = dedupeTetoLines(
      (Array.isArray(parsed.pendingItems) ? parsed.pendingItems : [])
        .map((item) => cleanLine(item, 90))
        .filter(Boolean),
      4
    )
    const needsAction = Boolean(parsed.needsAction) || pendingItems.length > 0
    if (!summary && completedItems.length === 0 && pendingItems.length === 0) {
      return null
    }
    return { summary, completedItems, pendingItems, needsAction }
  } catch {
    return null
  }
}

export function buildTetoMergeCompressPrompt(input: {
  requirementName: string
  bigTaskTitle: string
  request: TetoMergeCompressRequest
  tetoMemoryHints?: readonly string[]
}): string {
  const { request } = input
  const memoryBlock = formatTetoMemoryPromptBlock(input.tetoMemoryHints ?? [])
  const attachmentIndex = (request.sourceAttachments ?? [])
    .slice(0, 6)
    .map(
      (att) =>
        `${att.kind === 'image' ? '图' : '文件'}:${att.name}${att.path ? `(${att.path})` : ''}`
    )
    .join('；')
  return [
    '你是 Orca 编排体系的 02 号记忆整理与合并压缩官 Teto（重音テト）。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    '任务：把待合并小任务 #source 的冗长历史对话/追加指令，压缩为极精简的高信噪比增量摘要，避免向目标高档模型会话灌入噪音和旧截图。',
    '严格原则：',
    '1. summary：<=95 字概括本次合并后目标任务需要知道的核心上下文。',
    '2. completedItems：最多 3 条（每条 <=75 字）提炼源任务已经做完/已验证的结论；避免罗列过程流水账。',
    '3. pendingItems：最多 4 条（每条 <=85 字）提炼仍未闭环、需要目标任务继续处理的新要求/遗留问题；若源任务内容全部已完成且无新待办，返回空数组 []。',
    '4. needsAction：仅当存在需要目标会话立刻动手处理的未闭环事项或用户明确新指令时置 true，否则置 false。',
    '5. 严禁虚构不存在的结论、文件或提交号。',
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 所属需求与大任务 ---\n需求: ${input.requirementName}\n大任务: ${input.bigTaskTitle}`,
    `--- 目标任务 #${request.targetSeq} ---\n标题: ${request.targetTitle}\n现有备注:\n${request.targetNotes.trim().slice(0, 900) || '（空）'}`,
    `--- 待合并源任务 #${request.sourceSeq} ---\n标题: ${request.sourceTitle}\n合并说明: ${request.userReason?.trim() || '（无）'}\n源任务备注与历史指令:\n${request.sourceNotes.trim().slice(0, 2200) || '（空）'}`,
    ...(request.sourceLastReply?.trim()
      ? [`源会话最新结论:\n${request.sourceLastReply.trim().slice(0, 1600)}`]
      : []),
    ...(attachmentIndex
      ? [`源任务历史附件索引（不重传像素，仅记录路径）:\n${attachmentIndex}`]
      : [])
  ].join('\n\n')
}

function formatOldAttachmentIndexLines(
  attachments: readonly TetoMergeAttachmentRef[] | undefined
): string[] {
  const items = (attachments ?? []).slice(0, 5)
  if (items.length === 0) {
    return []
  }
  const refs = items.map((att) => (att.path ? `${att.name} (${att.path})` : att.name))
  const extra = (attachments?.length ?? 0) > items.length ? ` 等共 ${attachments!.length} 个` : ''
  return [`历史旧附件已归档保留（不重传图片省上下文，按需自查）：${refs.join('；')}${extra}`]
}

export function formatTetoCompactMergePrompt(input: {
  sourceSeq: number
  sourceTitle: string
  targetSeq: number
  userReason?: string
  summary: string
  completedItems: readonly string[]
  pendingItems: readonly string[]
  sourceAttachments?: readonly TetoMergeAttachmentRef[]
}): string {
  const lines: string[] = [
    `[Teto 合并压缩摘要] 任务 #${input.sourceSeq}「${input.sourceTitle}」已合并至当前任务 #${input.targetSeq}（原重复会话已清理）。`
  ]
  const trimmedReason = input.userReason?.trim() ?? ''
  if (trimmedReason && !isSystemAutoMergeReason(trimmedReason)) {
    lines.push(`合并补充指令：${trimmedReason}`)
  }
  if (input.summary) {
    lines.push(`核心摘要：${input.summary}`)
  }
  if (input.completedItems.length > 0) {
    lines.push(`已完成沉淀：\n${input.completedItems.map((item) => `- ${item}`).join('\n')}`)
  }
  if (input.pendingItems.length > 0) {
    lines.push(`待继续处理增量：\n${input.pendingItems.map((item) => `- ${item}`).join('\n')}`)
  }
  lines.push(...formatOldAttachmentIndexLines(input.sourceAttachments))
  return lines.join('\n\n')
}

export function buildTetoDistillPrompt(input: {
  kind: TetoDistillKind
  requirement: RequirementItem
  bigTask: BigTaskItem
  sourceTitle: string
  sourceSeq?: number
  sourceNotes?: string
  userNote?: string
  lastReply?: string | null
  diffStat?: string
  tetoMemoryHints?: readonly string[]
}): string {
  const existingFacts =
    input.bigTask.pinnedFacts.length > 0
      ? input.bigTask.pinnedFacts.map((f, idx) => `${idx + 1}. ${f}`).join('\n')
      : '（当前无置顶定论）'
  const sourceHeader =
    input.sourceSeq !== undefined ? `#${input.sourceSeq} ${input.sourceTitle}` : input.sourceTitle
  const memoryBlock = formatTetoMemoryPromptBlock(input.tetoMemoryHints ?? [])
  return [
    '你是 Orca 编排体系的 02 号记忆整理、异步合并与质量账本官 Teto（重音テト）。严禁调用任何工具、严禁读文件、只输出符合 Schema 的 JSON。',
    `场景：${TETO_KIND_LABELS[input.kind]}。你需要把最新进展与已有置顶定论原地融合压缩，输出高信噪比定论。`,
    '严格原则：',
    '1. pinnedFacts：输出更新后完整的大任务置顶定论数组（最多 6 条，每条 <=85 字）。保留仍然有效的旧定论，合并重复项，移除已被新结论推翻或生硬拼接的噪音串（如「合并自…」「吸收 #N…」）。',
    '2. l2Bullets：提炼 0-3 条真正值得写入分支唯一 L2 笔记的持久定论/约束/避坑点，每条必须以 `[decision]`、`[constraint]`、`[pitfall]` 或 `[progress]` 开头；不要写入一次性临时调试噪音、Token 或密钥。',
    '3. summary：<=75 字的一句话结项/合流结论。',
    '4. 严禁虚构未出现的提交号、测试结果或事实。',
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 需求与目标大任务 ---\n需求: ${input.requirement.name} (repo=${input.requirement.repoName ?? '-'}, branch=${input.requirement.branch ?? '-'})\n目标大任务: ${input.bigTask.title}\n现有置顶定论:\n${existingFacts}`,
    `--- 本次收口/合流源材料 ---\n对象: ${sourceHeader}`,
    ...(input.userNote?.trim() ? [`用户补充说明:\n${input.userNote.trim().slice(0, 800)}`] : []),
    ...(input.sourceNotes?.trim() ? [`任务备注:\n${input.sourceNotes.trim().slice(0, 1400)}`] : []),
    ...(input.lastReply?.trim() ? [`会话最终结论:\n${input.lastReply.trim().slice(0, 2200)}`] : []),
    ...(input.diffStat?.trim()
      ? [`工作区 git diff --stat:\n${input.diffStat.trim().slice(0, 600)}`]
      : [])
  ].join('\n\n')
}
