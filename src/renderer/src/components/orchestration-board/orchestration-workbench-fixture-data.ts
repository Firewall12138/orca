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
        lastActiveAt: now - 2 * 86_400_000,
        createdAt: now
      },
      {
        id: 'req-acl',
        name: '多区 ACL 收口',
        worktreeId: 'wt-acl',
        worktreePath: '/workspace/acl-sync',
        repoName: 'poi_api',
        branch: 'chore/acl-eu',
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
        title: '方案与 IDL 演进',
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
        pinnedFacts: ['D-001 沿用原推荐位透传字段', 'D-002 仅新增兼容扩展位'],
        order: 0,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'bt-data',
        requirementId: 'req-place',
        title: '离线数据与联调',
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
      },
      {
        id: 'stg-2',
        title: '补拉近三天离线 Hive 对账指标',
        body: '对照 offline-dq 口径检查差异行数。',
        attachments: [],
        source: 'local',
        requirementId: null,
        suggestion: {
          requirementId: 'req-offline',
          requirementName: '离线指标对账',
          confidence: 0.86,
          reason: '命中关键词「离线」'
        },
        classifying: false,
        feishuOrigin: null,
        createdAt: now
      }
    ]
  }
}
