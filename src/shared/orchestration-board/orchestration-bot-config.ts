export type BotCapabilityRole = 'dispatcher' | 'intake' | 'memory'

export type DirectDispatchMode = 'board_auto' | 'bot_chat'

export type DirectDispatchConfig = {
  mode: DirectDispatchMode
  targetBotId: string | null
  targetBotName: string | null
  openNewChat: boolean
  focusNewChat: boolean
}

export type BotRoleBindings = {
  dispatcherBotId: string | null
  intakeBotId: string | null
  memoryBotId: string | null
}

export type OrchestrationBotConfig = {
  /** Built-in Vocaloid preset pack (3 core + 5 optional expansion). Disabled by default for new installs. */
  vocaloidPresetEnabled: boolean
  /** Hide built-in Vocaloid preset bots across desktop & mobile and pause them without deleting history. */
  hideVocaloidPresetBots: boolean
  /** Which of the 5 optional expansion Vocaloid bots (by rosterId, e.g. 'bot-yuki') are enabled. */
  enabledExpansionBotIds: string[]
  /** Additional user-hidden bot IDs. */
  hiddenBotIds: string[]
  /** Decoupled bindings from board roles to any user Bot (null = unbound / model-only). */
  roleBindings: BotRoleBindings
  /** Target and conversation behavior for the compact Inbox / OutsideCapture direct-dispatch button. */
  directDispatch: DirectDispatchConfig
}

export type AvailableBotSummary = {
  id: string
  name: string
  agent: string
  avatarColor?: string
  paused?: boolean
  isVocaloidPreset: boolean
  injectedCapabilities: BotCapabilityRole[]
}

export type DirectBotDispatchResult = {
  ok: boolean
  botId: string | null
  botName: string | null
  sessionId: string | null
  openedNewChat: boolean
  error?: string
}

export type BotCapabilityUpdateResult = {
  ok: boolean
  botId: string
  botName: string | null
  injectedCapabilities: BotCapabilityRole[]
  error?: string
}

/** 3 core built-in Vocaloid bots provisioned when the preset pack is turned on. */
export const VOCALOID_CORE_BOT_NAMES: readonly string[] = ['Miku', 'Teto', 'GUMI']

export type VocaloidExpansionBotMeta = {
  rosterId: string
  order: number
  name: string
  specialty: string
}

/** 5 optional expansion Vocaloid bots that users can enable individually (0..5). */
export const VOCALOID_EXPANSION_BOTS: readonly VocaloidExpansionBotMeta[] = [
  { rosterId: 'bot-yuki', order: 4, name: 'Yuki', specialty: '细节点检与边界守门' },
  { rosterId: 'bot-vflower', order: 5, name: 'V flower', specialty: '攻坚排障与方案挑刺' },
  { rosterId: 'bot-yukari', order: 6, name: 'Yukari', specialty: '跨仓架构与契约演进' },
  { rosterId: 'bot-rin', order: 7, name: 'Rin', specialty: '联调冲刺与 BugBash 闭环' },
  { rosterId: 'bot-ia', order: 8, name: 'IA', specialty: '离线数据与可观测对账' }
]

/** Canonical names of all 8 built-in Vocaloid preset bots (3 core + 5 expansion). */
export const VOCALOID_PRESET_BOT_NAMES: readonly string[] = [
  ...VOCALOID_CORE_BOT_NAMES,
  ...VOCALOID_EXPANSION_BOTS.map((bot) => bot.name)
]

const VOCALOID_CORE_NAME_SET = new Set(
  VOCALOID_CORE_BOT_NAMES.map((name) => name.trim().toLowerCase())
)

const VOCALOID_EXPANSION_ID_SET = new Set(VOCALOID_EXPANSION_BOTS.map((bot) => bot.rosterId))

const VOCALOID_EXPANSION_ID_BY_NAME = new Map(
  VOCALOID_EXPANSION_BOTS.map((bot) => [bot.name.trim().toLowerCase(), bot.rosterId])
)

const VOCALOID_PRESET_NAME_SET = new Set(
  VOCALOID_PRESET_BOT_NAMES.map((name) => name.trim().toLowerCase())
)

export function isVocaloidPresetBotName(name: string | null | undefined): boolean {
  if (!name) {
    return false
  }
  return VOCALOID_PRESET_NAME_SET.has(name.trim().toLowerCase())
}

export function isVocaloidCoreBotName(name: string | null | undefined): boolean {
  if (!name) {
    return false
  }
  return VOCALOID_CORE_NAME_SET.has(name.trim().toLowerCase())
}

export function vocaloidExpansionRosterIdByName(name: string | null | undefined): string | null {
  if (!name) {
    return null
  }
  return VOCALOID_EXPANSION_ID_BY_NAME.get(name.trim().toLowerCase()) ?? null
}

export function isVocaloidExpansionBotName(name: string | null | undefined): boolean {
  return vocaloidExpansionRosterIdByName(name) !== null
}

export const DEFAULT_DIRECT_DISPATCH_CONFIG: DirectDispatchConfig = {
  mode: 'board_auto',
  targetBotId: null,
  targetBotName: null,
  openNewChat: true,
  focusNewChat: false
}

export const DEFAULT_ORCHESTRATION_BOT_CONFIG: OrchestrationBotConfig = {
  vocaloidPresetEnabled: false,
  hideVocaloidPresetBots: false,
  enabledExpansionBotIds: [],
  hiddenBotIds: [],
  roleBindings: {
    dispatcherBotId: null,
    intakeBotId: null,
    memoryBotId: null
  },
  directDispatch: DEFAULT_DIRECT_DISPATCH_CONFIG
}

export function normalizeOrchestrationBotConfig(
  raw?: Partial<OrchestrationBotConfig> | null,
  fallbackPresetEnabled = false
): OrchestrationBotConfig {
  const direct = raw?.directDispatch
  const roles = raw?.roleBindings
  const enabledExpansionBotIds = Array.isArray(raw?.enabledExpansionBotIds)
    ? [...new Set(raw.enabledExpansionBotIds.filter((id) => VOCALOID_EXPANSION_ID_SET.has(id)))]
    : []
  return {
    vocaloidPresetEnabled: raw?.vocaloidPresetEnabled ?? fallbackPresetEnabled,
    hideVocaloidPresetBots: raw?.hideVocaloidPresetBots ?? false,
    enabledExpansionBotIds,
    hiddenBotIds: Array.isArray(raw?.hiddenBotIds)
      ? raw.hiddenBotIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      : [],
    roleBindings: {
      dispatcherBotId: roles?.dispatcherBotId?.trim() || null,
      intakeBotId: roles?.intakeBotId?.trim() || null,
      memoryBotId: roles?.memoryBotId?.trim() || null
    },
    directDispatch: {
      mode: direct?.mode === 'bot_chat' ? 'bot_chat' : 'board_auto',
      targetBotId: direct?.targetBotId?.trim() || null,
      targetBotName: direct?.targetBotName?.trim() || null,
      openNewChat: direct?.openNewChat ?? true,
      focusNewChat: direct?.focusNewChat ?? false
    }
  }
}

/**
 * Unified bot visibility predicate shared by Desktop sidebar and Mobile/paired `bots.list` RPC.
 * Built-in Vocaloid bots are hidden when the preset pack is off, one-click hide is on, or an
 * expansion bot is not selected in `enabledExpansionBotIds`.
 */
export function isBotHiddenByBoardConfig(
  bot: { id: string; name: string },
  rawConfig?: Partial<OrchestrationBotConfig> | null
): boolean {
  const config = normalizeOrchestrationBotConfig(rawConfig)
  if (config.hiddenBotIds.includes(bot.id)) {
    return true
  }
  if (!isVocaloidPresetBotName(bot.name)) {
    return false
  }
  if (config.hideVocaloidPresetBots || !config.vocaloidPresetEnabled) {
    return true
  }
  const expansionId = vocaloidExpansionRosterIdByName(bot.name)
  if (expansionId && !config.enabledExpansionBotIds.includes(expansionId)) {
    return true
  }
  return false
}

/** Lowercased names of Vocaloid preset bots that should currently be provisioned and active. */
export function enabledVocaloidPresetNameSet(
  rawConfig?: Partial<OrchestrationBotConfig> | null
): Set<string> {
  const config = normalizeOrchestrationBotConfig(rawConfig)
  const allowed = new Set<string>()
  if (!config.vocaloidPresetEnabled || config.hideVocaloidPresetBots) {
    return allowed
  }
  for (const coreName of VOCALOID_CORE_BOT_NAMES) {
    allowed.add(coreName.trim().toLowerCase())
  }
  for (const exp of VOCALOID_EXPANSION_BOTS) {
    if (config.enabledExpansionBotIds.includes(exp.rosterId)) {
      allowed.add(exp.name.trim().toLowerCase())
    }
  }
  return allowed
}

export function resolveDirectDispatchButtonPresentation(
  rawConfig?: Partial<OrchestrationBotConfig> | null
): {
  label: string
  dropLabel: string
  tooltip: string
} {
  const config = normalizeOrchestrationBotConfig(rawConfig)
  if (config.directDispatch.mode === 'bot_chat' && config.directDispatch.targetBotId) {
    const rawName = config.directDispatch.targetBotName?.trim() || 'Bot'
    const shortName = rawName.length > 8 ? `${rawName.slice(0, 8)}...` : rawName
    const chatMode = config.directDispatch.openNewChat ? '开新对话' : '续接主对话'
    return {
      label: `直交 ${shortName}`,
      dropLabel: `拖给 ${shortName}`,
      tooltip: `直交「${rawName}」（${chatMode}，可在编排设置修改）`
    }
  }
  const usingMikuPreset =
    config.vocaloidPresetEnabled &&
    !config.hideVocaloidPresetBots &&
    !config.roleBindings.dispatcherBotId
  if (usingMikuPreset) {
    return {
      label: '直交 Miku',
      dropLabel: '拖给 Miku',
      tooltip: '自动路由至需求工作区，无法归属时转交 Miku（可在编排设置切换目标 Bot）'
    }
  }
  return {
    label: '直交派单',
    dropLabel: '拖给自动派单',
    tooltip: '自动路由至需求工作区执行（可在编排设置中改为直交指定 Bot 并开新对话）'
  }
}
