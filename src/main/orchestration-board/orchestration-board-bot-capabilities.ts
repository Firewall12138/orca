import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import type {
  BotCapabilityRole,
  BotCapabilityUpdateResult
} from '../../shared/orchestration-board/orchestration-board-types'
import type { BotController } from '../bots/bot-controller'

export const BOT_CAPABILITY_ROLES: readonly BotCapabilityRole[] = ['dispatcher', 'intake', 'memory']

export type BotCapabilitySpec = {
  role: BotCapabilityRole
  title: string
  summary: string
  markdown: string
}

export const BOT_CAPABILITY_SPECS: Record<BotCapabilityRole, BotCapabilitySpec> = {
  dispatcher: {
    role: 'dispatcher',
    title: '调度路由（总控与任务归属分配）',
    summary: '承接待办直派与飞书入站，按「需求 / 大任务 / 小任务」精准路由并写入看板路由文件。',
    markdown: [
      '## Orca 编排能力：调度路由（Dispatcher）',
      '- **纯分发路由器**：承接待办箱/浮窗直派或飞书入站，按「需求（Worktree）-> 大任务（独立并行泳道）-> 小任务（单次可验收交付）」完成精准划分并写入路由 JSON 文件。',
      '- **路由铁律**：若任务跨子领域或仅有空占位大任务，使用 `create_big_task` 新建独立大任务；严禁越权阅读业务代码、提出优化方案或创建多余 Bot 工作项，完成分配后用 1 句话回复归属结果；信息不足时用 1 句话询问归属需求。',
      '- **安全红线**：生产写入、TCC 正式发布、覆盖含白板飞书文档与推送共享分支，必须先获主人明确确认。'
    ].join('\n')
  },
  intake: {
    role: 'intake',
    title: '待办分拣与任务装配（Intake）',
    summary: '静默提纯外部转发/截图/零散想法，生成简短标题、摘要与归属需求建议。',
    markdown: [
      '## Orca 编排能力：待办分拣与任务装配（Intake）',
      '- **静默提纯**：对进入待办收件箱与桌面浮窗的输入提炼 `<=16` 字短标题、2 行摘要与推荐归属需求，标出疑似重复卡片。',
      '- **零瞬移原则**：仅附建议标签，绝不擅自移走待办卡片或私自启动代码执行，等待主人拖拽或确认后装配为规范大/小任务。'
    ].join('\n')
  },
  memory: {
    role: 'memory',
    title: '记忆整理与合并压缩（Memory）',
    summary: '后台提炼任务定论、压缩合并上下文、维护分支唯一 L2 笔记与证据链复盘。',
    markdown: [
      '## Orca 编排能力：记忆整理与合并压缩（Memory）',
      '- **异步合流与压缩**：任务收口或合并时，提炼置顶事实（`[decision]` / `[constraint]` / `[pitfall]`），过滤冗余上下文与旧附件，仅保留可核验的结论与待办增量。',
      '- **三级记忆纪律**：特性分支只更新唯一 L2 笔记，临时泳道/工单号留在归档不污染 L3；未附真实运行证据的断言一律标注为静态推断；严禁落盘密钥、Token 或 Cookie。'
    ].join('\n')
  }
}

function startMarker(role: BotCapabilityRole): string {
  return `<!-- orca-orchestration-capability:${role}:start -->`
}

function endMarker(role: BotCapabilityRole): string {
  return `<!-- orca-orchestration-capability:${role}:end -->`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function blockRegex(role: BotCapabilityRole): RegExp {
  return new RegExp(
    `\\n?${escapeRegExp(startMarker(role))}[\\s\\S]*?${escapeRegExp(endMarker(role))}\\n?`,
    'g'
  )
}

function formatCapabilityBlock(role: BotCapabilityRole): string {
  return [startMarker(role), BOT_CAPABILITY_SPECS[role].markdown, endMarker(role)].join('\n')
}

export function detectInjectedCapabilities(soulText: string): BotCapabilityRole[] {
  return BOT_CAPABILITY_ROLES.filter(
    (role) => soulText.includes(startMarker(role)) && soulText.includes(endMarker(role))
  )
}

/** Non-destructively adds, updates, or removes modular orchestration capability blocks in SOUL.md. */
export function applyCapabilityBlocksToSoul(
  existingSoul: string,
  desiredRoles: readonly BotCapabilityRole[]
): string {
  const desiredSet = new Set<BotCapabilityRole>(desiredRoles)
  let next = existingSoul.replace(/\r\n/g, '\n')

  for (const role of BOT_CAPABILITY_ROLES) {
    const regex = blockRegex(role)
    const block = formatCapabilityBlock(role)
    const hasExisting = next.includes(startMarker(role)) && next.includes(endMarker(role))
    if (desiredSet.has(role)) {
      if (hasExisting) {
        next = next.replace(regex, `\n${block}\n`)
      } else {
        const trimmed = next.trimEnd()
        next = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`
      }
    } else if (hasExisting) {
      next = next.replace(regex, '\n')
    }
  }

  const normalized = next.replace(/\n{3,}/g, '\n\n').trim()
  return normalized ? `${normalized}\n` : ''
}

export function resolveBotSoulFilePath(folder: string): string {
  return join(homedir(), '.orca', 'bots', folder, 'SOUL.md')
}

export async function readBotInjectedCapabilities(folder: string): Promise<BotCapabilityRole[]> {
  try {
    const content = await readFile(resolveBotSoulFilePath(folder), 'utf8')
    return detectInjectedCapabilities(content)
  } catch {
    return []
  }
}

export async function updateBotCapabilities(
  bots: BotController | undefined,
  botId: string,
  desiredRoles: readonly BotCapabilityRole[]
): Promise<BotCapabilityUpdateResult> {
  if (!bots) {
    return {
      ok: false,
      botId,
      botName: null,
      injectedCapabilities: [],
      error: 'BotController 不可用'
    }
  }
  const bot = bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    return {
      ok: false,
      botId,
      botName: null,
      injectedCapabilities: [],
      error: '未找到目标 Bot，可能已被删除'
    }
  }
  const folder = bot.folder || botFolderName(bot.name)
  const botDir = join(homedir(), '.orca', 'bots', folder)
  const soulPath = join(botDir, 'SOUL.md')
  try {
    const existing = await readFile(soulPath, 'utf8').catch(() => `# ${bot.name}\n`)
    const updated = applyCapabilityBlocksToSoul(existing, desiredRoles)
    await mkdir(botDir, { recursive: true })
    await writeFile(soulPath, updated, 'utf8')
    return {
      ok: true,
      botId: bot.id,
      botName: bot.name,
      injectedCapabilities: detectInjectedCapabilities(updated)
    }
  } catch (error) {
    return {
      ok: false,
      botId: bot.id,
      botName: bot.name,
      injectedCapabilities: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
