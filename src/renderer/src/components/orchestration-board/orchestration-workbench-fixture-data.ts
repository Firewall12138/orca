import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../../../shared/orchestration-board/orchestration-board-defaults'
import type {
  OrchestrationBoardState,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'

function makeTask(
  partial: Pick<SubtaskItem, 'id' | 'seq' | 'bigTaskId' | 'title' | 'status' | 'engine'> &
    Partial<SubtaskItem>,
  now: number
): SubtaskItem {
  return {
    requirementId: 'req-place',
    slotId: null,
    queueOrder: 0,
    runs: [],
    activeRunId: null,
    externalWaitId: null,
    diffStat: null,
    question: null,
    replyDraft: null,
    feishuOrigin: null,
    attachments: [],
    notes: '',
    createdAt: now,
    updatedAt: now,
    ...partial
  }
}

export function buildOrchestrationFixtureState(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  const now = Date.now()
  return {
    ...base,
    nextSeq: 8,
    activeRequirementId: 'req-place',
    requirements: [
      {
        id: 'req-place',
        name: 'place-tab',
        worktreeId: 'wt-place',
        worktreePath: '/workspace/place-tab',
        repoName: 'local_review_sdd',
        branch: 'feat/place-tab',
        assignedBotId: 'bot-yuki',
        constraints: ['禁改子涵写入链路', 'TCC 写前回查'],
        autoNamingPending: false,
        lastActiveAt: now,
        createdAt: now
      },
      {
        id: 'req-offline',
        name: '离线指标对账',
        worktreeId: 'wt-offline',
        worktreePath: '/workspace/offline-dq',
        repoName: 'poi_data_jobs',
        branch: 'feat/dq-check',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: now - 10 * 86_400_000,
        createdAt: now
      }
    ],
    bigTasks: [
      {
        id: 'bt-erd',
        requirementId: 'req-place',
        title: '编排看板与桌面浮窗自进化',
        topology: 'dag',
        defaultEngine: { agent: 'trae', model: 'gpt-6.2-sol', effort: 'xhigh' },
        slots: [
          {
            id: 'slot-1',
            label: '主对话 #1',
            kind: 'persistent',
            busySubtaskId: 'st-2',
            sessionId: 'sess-1',
            tabId: 'tab-1',
            engine: { agent: 'trae', model: 'gpt-6.2-sol', effort: 'xhigh' },
            lastUsedAt: now
          },
          {
            id: 'slot-tmp-1',
            label: '临时 #1',
            kind: 'temporary',
            busySubtaskId: 'st-3',
            sessionId: 'sess-tmp-1',
            tabId: 'tab-tmp-1',
            engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
            lastUsedAt: now
          }
        ],
        pinnedFacts: [
          'D-001 沿用原推荐位透传字段，保持旧版客户端向下兼容',
          'D-002 设计定稿已冻结，所有卡片标题须完整展示且支持二级详情页'
        ],
        order: 0,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'bt-data',
        requirementId: 'req-place',
        title: '跨 Agent 调度与 Bot 体验优化',
        topology: 'iterative_pool',
        defaultEngine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'high' },
        slots: [
          {
            id: 'slot-2',
            label: 'HiveSQL 槽',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: 'sess-2',
            tabId: 'tab-2',
            engine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'high' },
            lastUsedAt: now
          },
          {
            id: 'slot-3',
            label: 'Dorado 槽',
            kind: 'persistent',
            busySubtaskId: 'st-5',
            sessionId: 'sess-3',
            tabId: 'tab-3',
            engine: DEFAULT_ENGINE,
            lastUsedAt: now
          }
        ],
        pinnedFacts: ['测试泳道 ppe_place_tab_01'],
        order: 1,
        createdAt: now,
        updatedAt: now
      }
    ],
    subtasks: [
      makeTask(
        {
          id: 'st-1',
          seq: 1,
          bigTaskId: 'bt-erd',
          title: '核对展示层兜底文案与空态逻辑',
          status: 'waiting',
          queueOrder: 1,
          engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' }
        },
        now
      ),
      makeTask(
        {
          id: 'st-2',
          seq: 2,
          bigTaskId: 'bt-erd',
          title: '补齐 feed_fyp_api 召回过滤与降级开关',
          status: 'running',
          slotId: 'slot-1',
          engine: { agent: 'trae', model: 'gpt-6.2-sol', effort: 'xhigh' },
          activeRunId: 'run-1',
          pendingInstructions: ['补充边界用例', '复核降级结果'].map((title, index) => ({
            id: `fixture-${index}`,
            title,
            text: title,
            createdAt: now,
            attachments: [],
            feishuOrigin: null
          })),
          runs: [
            {
              id: 'run-1',
              engine: { agent: 'trae', model: 'gpt-6.2-sol', effort: 'xhigh' },
              triggerKind: 'initial',
              sessionId: 'sess-1',
              tabId: 'tab-1',
              startedAt: now,
              endedAt: null,
              summary: '在主对话 #1 启动'
            }
          ],
          diffStat:
            ' services/feed_fyp_api/handler.go | 42 ++++++++---\n 1 file changed, 34 insertions(+), 8 deletions(-)',
          notes: '已核对历史 TCC 配置，等待单测跑完。'
        },
        now
      ),
      makeTask(
        {
          id: 'st-3',
          seq: 3,
          bigTaskId: 'bt-erd',
          title: '确认产品改口后旧版本客户端兼容策略',
          status: 'awaiting_reply',
          slotId: 'slot-tmp-1',
          engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
          question: {
            kind: 'decision',
            prompt: '低于 38.5 版本客户端是否直接下发空数组还是回退旧 tab 协议？'
          }
        },
        now
      ),
      makeTask(
        {
          id: 'st-4',
          seq: 4,
          bigTaskId: 'bt-erd',
          title: 'IDL 新增 place_card_meta 扩展字段并生成桩代码',
          status: 'reviewing',
          engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' }
        },
        now
      ),
      makeTask(
        {
          id: 'st-4b',
          seq: 7,
          bigTaskId: 'bt-erd',
          title: '打通会话运行态自动投影与热槽位接棒逻辑',
          status: 'reviewing',
          engine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' }
        },
        now
      ),
      makeTask(
        {
          id: 'st-4c',
          seq: 8,
          bigTaskId: 'bt-erd',
          title: '优化全局待办浮窗交互与 GUMI 静默识别提示',
          status: 'reviewing',
          engine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'high' }
        },
        now
      ),
      makeTask(
        {
          id: 'st-5',
          seq: 5,
          bigTaskId: 'bt-data',
          title: '查验近 7 天 Hive 分区写入延迟并补 Dorado 依赖',
          status: 'running',
          slotId: 'slot-3',
          externalWaitId: 'wait-1',
          engine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'high' }
        },
        now
      ),
      makeTask(
        {
          id: 'st-6',
          seq: 6,
          bigTaskId: 'bt-data',
          title: '导入 PPE 联调测试账号与置顶数据夹具',
          status: 'done',
          engine: { agent: 'cursor', model: 'gemini-4-neon', effort: 'medium' }
        },
        now
      )
    ],
    externalWaits: [
      {
        id: 'wait-1',
        requirementId: 'req-place',
        subtaskId: 'st-5',
        subtaskSeq: 5,
        title: 'PPE 泳道部署与 Hive 分区产出',
        scriptId: 'probe-ppe-ready',
        customCommand: null,
        status: 'watching',
        lastCheckedAt: now,
        lastOutput: 'waiting lane ppe_place_tab_01',
        intervalSec: 60,
        autoWake: true,
        createdAt: now
      }
    ],
    stagingCards: [
      {
        id: 'stg-1',
        title: 'QA 反馈 place-tab 下拉刷新偶发重复卡片',
        body: '飞书群 @Miku 转发截图与 logid，建议补充去重校验。',
        attachments: [],
        source: 'feishu',
        requirementId: null,
        suggestion: {
          requirementId: 'req-place',
          requirementName: 'place-tab',
          confidence: 0.94,
          reason: '命中关键词「place-tab」'
        },
        classifying: false,
        feishuOrigin: null,
        createdAt: now
      }
    ]
  }
}
