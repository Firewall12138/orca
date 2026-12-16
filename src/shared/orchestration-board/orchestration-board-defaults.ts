import type {
  AgentCatalogItem,
  EngineSelection,
  OrchestrationBoardState,
  ProbeScriptItem,
  VocaloidBotSlot
} from './orchestration-board-types'
import {
  buildUniversalDefaultAgentCatalog,
  DEFAULT_AGENT_VISIBILITY_PREFERENCES
} from './orchestration-agent-catalog'
import { DEFAULT_ORCHESTRATION_BOT_CONFIG } from './orchestration-bot-config'

export const ORCHESTRATION_BOARD_SCHEMA_VERSION = 1

export const DEFAULT_AGENT_CATALOG: AgentCatalogItem[] = buildUniversalDefaultAgentCatalog()

export const DEFAULT_ENGINE: EngineSelection = {
  agent: 'trae',
  model: 'glm-5.4',
  effort: 'max'
}

export const DEFAULT_VOCALOID_ROSTER: VocaloidBotSlot[] = [
  {
    id: 'bot-miku',
    order: 1,
    name: 'Miku',
    role: 'dispatcher',
    roleLabel: '总控与外联桥',
    boundRequirementId: null,
    status: 'active',
    defaultEngine: { agent: 'trae', model: 'gpt-6.2-sol', effort: 'xhigh' }
  },
  {
    id: 'bot-teto',
    order: 2,
    name: 'Teto',
    role: 'memory',
    roleLabel: '记忆与异步合并',
    boundRequirementId: null,
    status: 'active',
    defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'low' }
  },
  {
    id: 'bot-gumi',
    order: 3,
    name: 'GUMI',
    role: 'intake',
    roleLabel: '待办分拣与装配',
    boundRequirementId: null,
    status: 'active',
    defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'low' }
  },
  {
    id: 'bot-yuki',
    order: 4,
    name: 'Yuki',
    role: 'manager',
    roleLabel: '需求管家槽位',
    boundRequirementId: null,
    status: 'idle',
    defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'max' }
  },
  {
    id: 'bot-vflower',
    order: 5,
    name: 'V flower',
    role: 'manager',
    roleLabel: '需求管家槽位',
    boundRequirementId: null,
    status: 'idle',
    defaultEngine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' }
  },
  {
    id: 'bot-yukari',
    order: 6,
    name: 'Yukari',
    role: 'manager',
    roleLabel: '需求管家槽位',
    boundRequirementId: null,
    status: 'idle',
    defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'high' }
  },
  {
    id: 'bot-rin',
    order: 7,
    name: 'Rin',
    role: 'manager',
    roleLabel: '需求管家槽位',
    boundRequirementId: null,
    status: 'idle',
    defaultEngine: { agent: 'cursor', model: 'gemini-4-neon', effort: 'high' }
  },
  {
    id: 'bot-ia',
    order: 8,
    name: 'IA',
    role: 'manager',
    roleLabel: '需求管家槽位',
    boundRequirementId: null,
    status: 'idle',
    defaultEngine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'high' }
  }
]

export const DEFAULT_PROBE_SCRIPTS: ProbeScriptItem[] = [
  {
    id: 'probe-bits-pipeline-terminal',
    name: 'Bits 开发任务流水线终态探针',
    description:
      '0-Token 轮询 Bits 开发任务流水线直到终态（含 push 自动触发失效兜底），终态后自动按会话状态排队接棒',
    command: 'orca-bits-pipeline-watch probe --task-id <task_id> --auto-trigger',
    readyPattern: 'TERMINAL_SUCCESS|READY|SUCCEEDED',
    category: 'pipeline',
    builtIn: true
  },
  {
    id: 'probe-ppe-ready',
    name: 'PPE 泳道存活探针',
    description: '0-Token 检查目标泳道实例是否就绪，就绪后自动唤醒绑定小任务',
    command: 'echo "READY: ppe lane healthy"',
    readyPattern: 'READY|RUNNING|healthy',
    category: 'ppe',
    builtIn: true
  },
  {
    id: 'probe-tcc-draft',
    name: 'TCC 配置发布单检查',
    description: '检查 TCC Draft / 发布单审批状态与远端版本偏移',
    command: 'echo "READY: tcc draft approved"',
    readyPattern: 'READY|approved|published',
    category: 'acl',
    builtIn: true
  },
  {
    id: 'probe-hive-partition',
    name: 'Hive 分区就绪探针',
    description: '检查离线 Hive 目标分区数据是否产出完毕',
    command: 'echo "READY: partition available"',
    readyPattern: 'READY|available|p_date',
    category: 'data',
    builtIn: true
  }
]

export const DEFAULT_GLOBAL_REDLINES: string[] = [
  '生产数据写入前必须 dry-run 并二次确认',
  '含白板/图片/mention 飞书文档仅允许窄 replace_range + 写后回读',
  '严禁落盘或回显任何密钥、Token、Cookie',
  '禁止 git commit -a 或未授权推送 master',
  'TCC 配置修改必须写前回查远端、仅增量更新并写后回读'
]

export function createInitialOrchestrationBoardState(): OrchestrationBoardState {
  return {
    schemaVersion: ORCHESTRATION_BOARD_SCHEMA_VERSION,
    nextSeq: 1,
    activeRequirementId: null,
    autoAdvanceQueue: true,
    viewMode: 'requirement',
    outsideCaptureEnabled: false,
    floatingTriggersEnabled: true,
    requirements: [],
    bigTasks: [],
    subtasks: [],
    stagingCards: [],
    archive: [],
    hiddenWorktreeIds: [],
    mergeAdvisor: {
      lastScannedAt: null,
      lastBoardFingerprint: null,
      suggestions: [],
      dismissedPairKeys: []
    },
    externalWaits: [],
    probeScripts: DEFAULT_PROBE_SCRIPTS,
    vocaloidRoster: DEFAULT_VOCALOID_ROSTER,
    botConfig: DEFAULT_ORCHESTRATION_BOT_CONFIG,
    feishu: {
      enabled: false,
      region: 'feishu',
      appId: '',
      hasSecret: false,
      botName: '',
      botOpenId: '',
      defaultRoute: 'staging',
      allowedChatIds: [],
      allowedSenderOpenIds: [],
      wsState: 'disconnected',
      lastError: null,
      recentInbound: []
    },
    memory: {
      embeddingProfile: 'multilingual-e5-small',
      httpEndpoint: '',
      rerankerEnabled: true,
      basicMemoryRoot: '~/basic-memory'
    },
    redlines: {
      global: DEFAULT_GLOBAL_REDLINES,
      repoByPath: {}
    },
    agentCatalog: buildUniversalDefaultAgentCatalog(),
    agentPreferences: {
      favorites: [...DEFAULT_AGENT_VISIBILITY_PREFERENCES.favorites],
      hidden: [...DEFAULT_AGENT_VISIBILITY_PREFERENCES.hidden],
      onlyShowFavorites: DEFAULT_AGENT_VISIBILITY_PREFERENCES.onlyShowFavorites
    }
  }
}
