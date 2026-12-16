import type {
  BigTaskItem,
  OrchestrationBoardState,
  SubtaskItem,
  TaskIntentKind,
  TaskRoutingProfile
} from './orchestration-board-types'

const DOMAIN_SYNONYM_RULES: readonly { pattern: RegExp; tags: readonly string[] }[] = [
  {
    pattern: /状态|投影|热槽位|槽位|排队|接棒|幽灵|fifo|reconcile|slot|projection/i,
    tags: ['任务状态', '状态投影', '热槽位', '排队接棒']
  },
  {
    pattern: /ui|界面|卡片|截断|标题|排版|二级页面|详情页|布局|样式|展示不出来|bigtask/i,
    tags: ['看板UI', '卡片展示', '标题截断', '二级详情页']
  },
  {
    pattern: /浮窗|待办箱|分拣|gumi|capture|inbox|粘贴|附件/i,
    tags: ['桌面浮窗', '待办箱', 'GUMI分拣']
  },
  {
    pattern: /飞书|feishu|lark|派单|话题|回帖|转发/i,
    tags: ['飞书派单', '原话题回复']
  },
  {
    pattern: /记忆|memory|l2|teto|交接|折叠|归档|复盘/i,
    tags: ['共享记忆', 'L2交接', '任务合并']
  },
  {
    pattern: /bot|头像|裁剪|vocaloid|miku|引擎|模型|档位|分层路由/i,
    tags: ['Bot配置', '多模型路由']
  },
  {
    pattern: /state\.json|热重载|全新模式|历史会话|收编/i,
    tags: ['状态热重载', '会话归档']
  },
  {
    pattern: /敏感词|审核|antidirt|starling|翻译|toast|hate|zionazi/i,
    tags: ['敏感词审核', 'Starling翻译', 'Toast文案']
  },
  {
    pattern: /死信|dlq|离线|导入|刷数|saved|hive|dorado|反熵/i,
    tags: ['离线刷数', 'Saved导入', '死信队列']
  },
  {
    pattern: /bytegraph|存储|10tb|垃圾回收|缩量|扩容/i,
    tags: ['ByteGraph存储', '存储治理']
  },
  {
    pattern: /ude|合规|导出|t068|注销|封禁/i,
    tags: ['UDE合规', '数据导出']
  },
  {
    pattern: /qps|劣化|性能|压测|rhino|超时|容量|abtest/i,
    tags: ['性能优化', 'SG压测', 'QPS']
  },
  {
    pattern: /acl|bpm|tcc|发布|mr|跟车|监控|告警|权限|502/i,
    tags: ['多仓发布', 'TCC配置', 'ACL审批', '监控告警']
  },
  {
    pattern: /qa|回归|用例|可见性|私密|未成年|空清单|pm|口径/i,
    tags: ['QA回归', '可见性口径', '缺陷验收']
  }
]

const EPHEMERAL_HINT_RE = /^(测试|test|ping|试一下|看一下|问一下|什么情况)/i
const INVESTIGATION_HINT_RE = /(排查|定位|原因|为什么|什么情况|核查|审计|查一下)/i

function uniqueLimit(items: readonly string[], limit: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const cleaned = raw.trim()
    if (!cleaned) {
      continue
    }
    const key = cleaned.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(cleaned)
    if (out.length >= limit) {
      break
    }
  }
  return out
}

export function normalizeRoutingCompact(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '')
    .trim()
}

export function extractEntityAliases(text: string): string[] {
  const aliases: string[] = []
  const techMatches = text.match(/[a-zA-Z][a-zA-Z0-9_./:-]{2,36}/g) ?? []
  for (const match of techMatches) {
    const trimmed = match.replace(/^[./:-]+|[./:-]+$/g, '')
    if (trimmed.length < 3 || /^https?$/i.test(trimmed)) {
      continue
    }
    aliases.push(trimmed)
    if (trimmed.includes('-')) {
      aliases.push(trimmed.replace(/-/g, ''))
    }
    if (trimmed.includes('/')) {
      const tail = trimmed.slice(trimmed.lastIndexOf('/') + 1)
      if (tail.length >= 3) {
        aliases.push(tail)
      }
    }
  }
  return uniqueLimit(aliases, 14)
}

export function inferDomainTags(text: string): string[] {
  const tags: string[] = []
  for (const rule of DOMAIN_SYNONYM_RULES) {
    if (rule.pattern.test(text)) {
      tags.push(...rule.tags)
    }
  }
  return uniqueLimit(tags, 10)
}

export function inferIntentKind(title: string, notes = ''): TaskIntentKind {
  const combined = `${title} ${notes}`.trim()
  if (EPHEMERAL_HINT_RE.test(title.trim()) || title.trim().endsWith('测试任务')) {
    return 'ephemeral'
  }
  if (INVESTIGATION_HINT_RE.test(combined)) {
    return 'investigation'
  }
  return 'deliverable'
}

export function buildRoutingProfile(input: {
  title: string
  notes?: string
  diffStat?: string | null
  pinnedFacts?: readonly string[]
  existing?: TaskRoutingProfile
  extraDomainTags?: readonly string[]
  scopeSummary?: string
  intentKind?: TaskIntentKind
  now?: number
}): TaskRoutingProfile {
  const combined = [
    input.title,
    input.notes ?? '',
    input.diffStat ?? '',
    ...(input.pinnedFacts ?? [])
  ].join('\n')
  const domainTags = uniqueLimit(
    [
      ...(input.extraDomainTags ?? []),
      ...(input.existing?.domainTags ?? []),
      ...inferDomainTags(combined)
    ],
    10
  )
  const entityAliases = uniqueLimit(
    [...(input.existing?.entityAliases ?? []), ...extractEntityAliases(combined)],
    14
  )
  const scopeSummary =
    input.scopeSummary?.trim() ||
    input.existing?.scopeSummary?.trim() ||
    input.title.trim().slice(0, 32)
  return {
    domainTags,
    entityAliases,
    negativeTags: uniqueLimit(input.existing?.negativeTags ?? [], 12),
    intentKind:
      input.intentKind ?? input.existing?.intentKind ?? inferIntentKind(input.title, input.notes),
    scopeSummary,
    updatedAt: input.now ?? Date.now()
  }
}

/** Idempotently backfill hidden routing profiles on all bigTasks and subtasks without mutating already-populated cards. */
export function ensureBoardRoutingProfiles(
  state: OrchestrationBoardState,
  now = Date.now()
): OrchestrationBoardState {
  let changed = false
  const nextBigTasks: BigTaskItem[] = state.bigTasks.map((bt) => {
    if (bt.routingProfile && bt.routingProfile.domainTags.length > 0) {
      return bt
    }
    changed = true
    return {
      ...bt,
      routingProfile: buildRoutingProfile({
        title: bt.title,
        pinnedFacts: bt.pinnedFacts,
        existing: bt.routingProfile,
        now
      })
    }
  })
  const nextSubtasks: SubtaskItem[] = state.subtasks.map((sub) => {
    if (sub.routingProfile && sub.routingProfile.scopeSummary) {
      return sub
    }
    changed = true
    return {
      ...sub,
      routingProfile: buildRoutingProfile({
        title: sub.title,
        notes: sub.notes,
        diffStat: sub.diffStat,
        existing: sub.routingProfile,
        intentKind: sub.ephemeral ? 'ephemeral' : undefined,
        now
      })
    }
  })
  return changed ? { ...state, bigTasks: nextBigTasks, subtasks: nextSubtasks } : state
}
