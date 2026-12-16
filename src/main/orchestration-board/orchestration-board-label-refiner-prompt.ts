import type {
  BigTaskItem,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'
import { formatGumiMemoryPromptBlock } from './orchestration-board-gumi-memory'

const GENERIC_BIG_TASK_RE = /^(主链路开发|默认大任务|待整理|临时任务|新大任务|方案与开发)$/

export type TaskLabelRefineRequest = {
  mode: 'subtask_and_big_task' | 'big_task_only'
  bigTaskId: string
  subtaskId?: string | null
  newInstruction?: string
}

export type TaskLabelRefineParsed = {
  subtaskTitle: string
  subtaskSummary: string
  domainTags: string[]
  shouldUpdateBigTaskTitle: boolean
  bigTaskTitle: string
}

export type TaskLabelRefineResult = {
  ok: boolean
  updatedSubtask: boolean
  updatedBigTask: boolean
  subtaskTitle?: string
  bigTaskTitle?: string
}

export const TASK_LABEL_REFINE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'subtaskTitle',
    'subtaskSummary',
    'domainTags',
    'shouldUpdateBigTaskTitle',
    'bigTaskTitle'
  ],
  properties: {
    subtaskTitle: { type: 'string' },
    subtaskSummary: { type: 'string' },
    domainTags: { type: 'array', items: { type: 'string' } },
    shouldUpdateBigTaskTitle: { type: 'boolean' },
    bigTaskTitle: { type: 'string' }
  }
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') {
    return ''
  }
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/@_user_\d+/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[#*\-\s「『"']+|[」』"'。；;]+$/g, '')
    .slice(0, maxLen)
}

export function parseTaskLabelRefineJson(raw: string): TaskLabelRefineParsed | null {
  const trimmed = raw.trim()
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const obj = JSON.parse(jsonText) as Record<string, unknown>
    const domainTags = Array.isArray(obj.domainTags)
      ? [...new Set(obj.domainTags.map((item) => cleanText(item, 14)).filter(Boolean))].slice(0, 5)
      : []
    return {
      subtaskTitle: cleanText(obj.subtaskTitle, 24),
      subtaskSummary: cleanText(obj.subtaskSummary, 44),
      domainTags,
      shouldUpdateBigTaskTitle: obj.shouldUpdateBigTaskTitle === true,
      bigTaskTitle: cleanText(obj.bigTaskTitle, 16)
    }
  } catch {
    return null
  }
}

export function buildTaskLabelRefinePrompt(input: {
  mode: TaskLabelRefineRequest['mode']
  requirementName: string
  bigTask: BigTaskItem
  subtasksInBigTask: readonly SubtaskItem[]
  targetSubtask: SubtaskItem | null
  newInstruction?: string
  gumiMemoryHints?: readonly string[]
}): string {
  const siblingLines = input.subtasksInBigTask
    .slice(-8)
    .map((sub) => `- #${sub.seq} [${sub.status}] ${sub.title}`)
    .join('\n')
  const isGenericBt = GENERIC_BIG_TASK_RE.test(input.bigTask.title.trim())
  const targetBlock = input.targetSubtask
    ? [
        `目标小任务：#${input.targetSubtask.seq}「${input.targetSubtask.title}」`,
        input.targetSubtask.routingProfile?.scopeSummary
          ? `原摘要：${input.targetSubtask.routingProfile.scopeSummary}`
          : '',
        input.targetSubtask.notes.trim()
          ? `累计上下文：\n${input.targetSubtask.notes.trim().slice(-1200)}`
          : ''
      ]
        .filter(Boolean)
        .join('\n')
    : '目标小任务：无（仅审视大任务主题）'

  const memoryBlock = formatGumiMemoryPromptBlock(input.gumiMemoryHints ?? [])

  return [
    '你是 Orca 编排看板的轻量标题与摘要提炼助手。严禁调用工具、严禁读文件，只输出符合 JSON Schema 的精炼结果。',
    '提炼准则：',
    '1. subtaskTitle（<=22字）：当 mode=subtask_and_big_task 时，把原小任务与最新追加/合并指令合流成一个精准、简洁、无口语废话的任务短标题（去掉「帮我看看/这个/HTML标签/转发噪音」），让用户一眼看懂这张卡当前负责的全部范围；mode=big_task_only 时返回空字符串。',
    '2. subtaskSummary（<=40字）：一句话精准概括小任务当前覆盖的核心对象与目标（不要机械复述标题，补充关键模块/动作/验收点）；mode=big_task_only 时返回空字符串。',
    '3. domainTags：2~4 个精准领域关键词（如 API/TCC/监控/浮窗）。',
    `4. shouldUpdateBigTaskTitle + bigTaskTitle（<=16字）：${isGenericBt ? '当前大任务标题为默认占位名，请务必提炼真实主题并将 shouldUpdateBigTaskTitle 设为 true。' : '仅当大任务内任务明显扩展或原大任务标题已不准确时才设为 true 并给新标题；若原标题已经精准贴切，设为 false 保持稳定。'}`,
    ...(memoryBlock ? [memoryBlock] : []),
    `--- 上下文 ---\nmode: ${input.mode}\n所属需求：${input.requirementName}\n当前大任务标题：${input.bigTask.title}`,
    `大任务下小任务清单：\n${siblingLines || '- 暂无'}`,
    targetBlock,
    ...(input.newInstruction?.trim()
      ? [`本次新增/复用指令：\n${input.newInstruction.trim().slice(0, 800)}`]
      : [])
  ].join('\n\n')
}
