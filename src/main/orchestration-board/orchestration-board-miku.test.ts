import { describe, expect, it } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { executeMikuDispatch } from './orchestration-board-miku'
import { buildMikuTriagePrompt } from './orchestration-board-miku-helpers'
import { applyMikuRouteDecision } from './orchestration-board-miku-routes'
import { buildStrongTriagePrompt } from './orchestration-board-triage-llm'

function makeState(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-orca',
    requirements: [
      {
        id: 'req-orca',
        name: 'Orca-自进化',
        worktreeId: 'wt-orca',
        worktreePath: '/tmp/orca',
        repoName: 'Orca-自进化',
        branch: 'Orca-自进化',
        assignedBotId: 'bot-vflower',
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      },
      {
        id: 'req-place-tab',
        name: 'place-tab',
        worktreeId: 'wt-place-tab',
        worktreePath: '/tmp/place-tab',
        repoName: 'local_review_sdd',
        branch: 'place-tab',
        assignedBotId: 'bot-yuki',
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-orca',
        requirementId: 'req-orca',
        title: '编排看板自进化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-orca',
            label: '主槽',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: 'sess-orca-hot',
            tabId: 'structured-agent-session-sess-orca-hot',
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'bt-place',
        requirementId: 'req-place-tab',
        title: '主链路开发',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-place',
            label: '主对话 #1',
            kind: 'persistent',
            busySubtaskId: null,
            sessionId: null,
            tabId: null,
            engine: DEFAULT_ENGINE,
            lastUsedAt: 1000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration board Miku dispatch', () => {
  it('routes placetab测试任务 into place-tab cold slot without waking Miku bot in parallel', async () => {
    let state = makeState()
    const sentToMiku: string[] = []
    const launchedIds: string[] = []
    const reusedSends: string[] = []

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async (prompt) => {
          sentToMiku.push(prompt)
          return { ok: true, sessionId: 'miku-sess-1' }
        },
        sendToExistingSession: async (req) => {
          reusedSends.push(req.sessionId)
          return { ok: true }
        },
        emitLaunchSubtask: (id) => launchedIds.push(id),
        mikuRoutesDir: '/tmp/miku-routes'
      },
      { text: 'placetab测试任务', source: 'dropzone' }
    )

    expect(res.outcome).toBe('enqueued_running')
    expect(res.requirementId).toBe('req-place-tab')
    expect(res.bigTaskId).toBe('bt-place')
    expect(res.mikuNotified).toBe(false)
    expect(res.deliveredInMain).toBe(false)
    expect(sentToMiku).toEqual([])
    expect(reusedSends).toEqual([])
    expect(launchedIds).toEqual([res.subtaskId])
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.requirementId).toBe('req-place-tab')
  })

  it('opens a dedicated fresh session for a new subtask without polluting a previous unrelated slot session', async () => {
    let state = makeState()
    const sentToMiku: string[] = []
    const launchedIds: string[] = []
    const reusedSends: { sessionId: string; prompt: string }[] = []

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async (prompt) => {
          sentToMiku.push(prompt)
          return { ok: true, sessionId: 'miku-sess-1' }
        },
        sendToExistingSession: async (req) => {
          reusedSends.push({ sessionId: req.sessionId, prompt: req.prompt })
          return { ok: true }
        },
        emitLaunchSubtask: (id) => launchedIds.push(id),
        mikuRoutesDir: '/tmp/miku-routes'
      },
      { text: 'orca的bug，检查浮窗', source: 'local' }
    )

    expect(res.outcome).toBe('enqueued_running')
    expect(res.requirementId).toBe('req-orca')
    expect(res.deliveredInMain).toBe(false)
    expect(sentToMiku).toEqual([])
    expect(launchedIds).toEqual([res.subtaskId])
    expect(reusedSends).toEqual([])
  })

  it('keeps unmatched screenshot tasks in staging, sends pure-routing brief + image to Miku, and executes Miku route decision on hot slot', async () => {
    let state = makeState()
    const sentToMiku: { prompt: string; images?: readonly { path: string }[] }[] = []
    const launchedIds: string[] = []
    const reusedSends: string[] = []

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async (prompt, images) => {
          sentToMiku.push({ prompt, images })
          return { ok: true, sessionId: 'miku-sess-1' }
        },
        sendToExistingSession: async (req) => {
          reusedSends.push(req.sessionId)
          return { ok: true }
        },
        emitLaunchSubtask: (id) => launchedIds.push(id),
        mikuRoutesDir: '/tmp/miku-routes'
      },
      {
        text: '这的UI不太对呀，帮我看看',
        source: 'local',
        attachments: [
          {
            id: 'att-1',
            kind: 'image',
            name: 'shot.png',
            mimeType: 'image/png',
            path: '/tmp/shot.png'
          }
        ]
      }
    )

    expect(res.outcome).toBe('miku_triage')
    expect(res.requirementId).toBeNull()
    expect(res.subtaskId).toBeNull()
    expect(res.mikuNotified).toBe(true)
    expect(launchedIds).toEqual([])
    expect(state.subtasks).toHaveLength(0)
    expect(state.stagingCards).toHaveLength(1)
    expect(sentToMiku[0]?.prompt).toContain('仅做归属分配')
    expect(sentToMiku[0]?.prompt).toContain('严禁提出优化思路或设计方案')
    expect(sentToMiku[0]?.prompt).toContain('严禁创建 bot item')
    expect(sentToMiku[0]?.images).toEqual([{ path: '/tmp/shot.png' }])

    // Now Miku writes the routing decision JSON:
    const routed = await applyMikuRouteDecision(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToExistingSession: async (req) => {
          reusedSends.push(req.sessionId)
          return { ok: true }
        },
        emitLaunchSubtask: (id) => launchedIds.push(id)
      },
      {
        stagingCardId: res.stagingCardId!,
        requirementId: 'req-orca',
        bigTaskId: 'bt-orca',
        reason: '截图为编排看板界面'
      }
    )
    expect(routed.ok).toBe(true)
    expect(routed.deliveredInMain).toBe(false)
    expect(state.stagingCards).toHaveLength(0)
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.bigTaskId).toBe('bt-orca')
    expect(reusedSends).toEqual([])
    expect(launchedIds).toEqual([routed.subtaskId])
  })

  it('uses strong single-shot triage to append into an existing subtask instead of exploding cards', async () => {
    let state = makeState()
    state.subtasks.push({
      id: 'st-29',
      seq: 29,
      requirementId: 'req-orca',
      bigTaskId: 'bt-orca',
      title: '打通会话运行态自动投影与热槽位完成回收',
      status: 'reviewing',
      engine: DEFAULT_ENGINE,
      slotId: null,
      queueOrder: 0,
      runs: [
        {
          id: 'run-29-init',
          engine: DEFAULT_ENGINE,
          triggerKind: 'initial',
          sessionId: 'sess-st29-own',
          tabId: 'structured-agent-session-sess-st29-own',
          startedAt: 900,
          endedAt: 950,
          summary: '初始执行'
        }
      ],
      activeRunId: 'run-29-init',
      externalWaitId: null,
      diffStat: null,
      question: null,
      replyDraft: null,
      feishuOrigin: null,
      attachments: [],
      notes: '',
      createdAt: 1000,
      updatedAt: 1000
    })
    const reusedSends: string[] = []
    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async () => ({ ok: true, sessionId: 'miku-1' }),
        sendToExistingSession: async (req) => {
          reusedSends.push(req.sessionId)
          return { ok: true }
        },
        emitLaunchSubtask: () => undefined,
        mikuRoutesDir: '/tmp/miku-routes',
        runStrongTriage: async () => ({
          action: 'append_subtask',
          requirementId: 'req-orca',
          bigTaskId: 'bt-orca',
          targetSubtaskId: 'st-29',
          title: '',
          domainTags: ['任务状态', '幽灵进行中'],
          scopeSummary: '会话运行态投影与状态自愈',
          confidence: 0.93,
          reason: '属于任务状态投影与自愈模块，归入 #29'
        })
      },
      {
        text: '帮我处理一下placetab里面所有的任务状态，目前的状态不对，miku判断一下',
        source: 'local'
      }
    )

    expect(res.outcome).toBe('appended_running')
    expect(res.subtaskId).toBe('st-29')
    expect(res.canSplitAsNew).toBe(true)
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.runs).toHaveLength(2)
    expect(reusedSends).toEqual(['sess-st29-own'])
  })

  it('supports create_big_task: upgrades empty placeholder in place and opens a parallel track when needed', async () => {
    let state = makeState()
    // 1) place-tab only has an empty `主链路开发` placeholder -> should upgrade in place without leaving a shell.
    const first = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async () => ({ ok: true, sessionId: 'miku-1' }),
        sendToExistingSession: async () => ({ ok: false }),
        emitLaunchSubtask: () => undefined,
        mikuRoutesDir: '/tmp/miku-routes',
        runStrongTriage: async () => ({
          action: 'create_big_task',
          requirementId: 'req-place-tab',
          bigTaskId: null,
          newBigTaskTitle: '打分回退与转评恢复',
          newBigTaskTopology: 'dag',
          targetSubtaskId: null,
          title: '单多地点打分下线并恢复转评',
          domainTags: ['打分回退', '转评恢复'],
          scopeSummary: '下线打分入口并恢复单POI转评',
          confidence: 0.92,
          reason: '开启独立业务子主题，升级空占位为专属大任务'
        })
      },
      { text: '多地点投稿推全，打分回退转评', source: 'feishu' }
    )

    expect(first.createdBigTask).toBe(true)
    expect(first.bigTaskTitle).toBe('打分回退与转评恢复')
    expect(state.bigTasks.filter((bt) => bt.requirementId === 'req-place-tab')).toHaveLength(1)

    // 2) Now place-tab already has a real BigTask -> a distinct domain opens a second parallel BigTask.
    const second = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: async () => ({ ok: true, sessionId: 'miku-1' }),
        sendToExistingSession: async () => ({ ok: false }),
        emitLaunchSubtask: () => undefined,
        mikuRoutesDir: '/tmp/miku-routes',
        runStrongTriage: async () => ({
          action: 'create_big_task',
          requirementId: 'req-place-tab',
          bigTaskId: null,
          newBigTaskTitle: '压测与性能优化',
          newBigTaskTopology: 'iterative_pool',
          targetSubtaskId: null,
          title: '修复列表接口单核QPS劣化',
          domainTags: ['压测', '性能优化'],
          scopeSummary: '独立性能压测泳道',
          confidence: 0.91,
          reason: '与打分回退属于不同领域泳道，需独立热槽并行'
        })
      },
      { text: '帮我压测一下列表接口的单核QPS劣化', source: 'local' }
    )

    expect(second.createdBigTask).toBe(true)
    expect(second.bigTaskTitle).toBe('压测与性能优化')
    const placeBts = state.bigTasks.filter((bt) => bt.requirementId === 'req-place-tab')
    expect(placeBts).toHaveLength(2)
    expect(placeBts[1]?.topology).toBe('iterative_pool')
  })

  it('applies Miku route JSON with create_big_task and exposes create_big_task rules in prompts', async () => {
    let state = makeState()
    state.stagingCards.push({
      id: 'stg-bt-1',
      title: 'POI UGC 索引场景调研',
      body: '分析 POI UGC 索引场景与位置接口演进',
      attachments: [],
      source: 'feishu',
      requirementId: null,
      suggestion: null,
      classifying: false,
      feishuOrigin: {
        appId: 'cli_1',
        chatId: 'oc_p2p',
        chatType: 'p2p',
        messageId: 'om_bt_1'
      },
      createdAt: 2000
    })
    const strongPrompt = buildStrongTriagePrompt(state, { title: '索引调研', body: '分析索引场景' })
    const mikuPrompt = buildMikuTriagePrompt({
      title: '索引调研',
      body: '分析索引场景',
      attachments: [],
      stagingCardId: 'stg-bt-1',
      mikuRoutesDir: '/tmp/miku-routes',
      state
    })
    expect(strongPrompt).toContain('create_big_task')
    expect(strongPrompt).toContain('10')
    expect(mikuPrompt).toContain('create_big_task')
    expect(mikuPrompt).toContain('空占位')

    const receipts: string[] = []
    const applied = await applyMikuRouteDecision(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToExistingSession: async () => ({ ok: false }),
        emitLaunchSubtask: () => undefined,
        onFeishuRouteApplied: async (_origin, text) => {
          receipts.push(text)
        }
      },
      {
        stagingCardId: 'stg-bt-1',
        action: 'create_big_task',
        requirementId: 'req-orca',
        newBigTaskTitle: '飞书与外部协作闭环',
        newBigTaskTopology: 'triage_pipeline',
        title: '排查索引场景接入',
        domainTags: ['索引', '调研']
      }
    )

    expect(applied.ok).toBe(true)
    expect(state.bigTasks.filter((bt) => bt.requirementId === 'req-orca')).toHaveLength(2)
    expect(receipts[0]).toContain('新建大任务')
  })

  it('honors user-specified agent/model/effort on create_big_task via Miku route even if route JSON omits engine', async () => {
    let state = makeState()
    state.agentCatalog = [
      {
        id: 'codex',
        label: 'Codex',
        available: true,
        models: [
          {
            id: 'llmbox/gemini-4-neon',
            label: 'llmbox/gemini-4-neon',
            efforts: ['low', 'medium', 'high', 'xhigh'],
            defaultEffort: 'high'
          }
        ]
      },
      {
        id: 'trae',
        label: 'Trae',
        available: true,
        models: [
          {
            id: 'glm-5.4',
            label: 'GLM-5.4',
            efforts: ['low', 'high', 'max'],
            defaultEffort: 'high'
          }
        ]
      }
    ]
    state.stagingCards.push({
      id: 'stg-engine-50',
      title: '编写地点Tab发展文档',
      body: '这个我觉得需要新开一个大任务，使用codex的gemini 4 neon high吧\n参考文档：https://example.com',
      attachments: [],
      source: 'local',
      requirementId: 'req-place',
      suggestion: null,
      classifying: false,
      feishuOrigin: null,
      createdAt: 3000
    })

    const applied = await applyMikuRouteDecision(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToExistingSession: async () => ({ ok: false }),
        emitLaunchSubtask: () => undefined
      },
      {
        stagingCardId: 'stg-engine-50',
        action: 'create_big_task',
        requirementId: 'req-place',
        newBigTaskTitle: '地点Tab发展文档',
        newBigTaskTopology: 'dag',
        title: '编写地点Tab发展文档'
      }
    )

    expect(applied.ok).toBe(true)
    const createdBt = state.bigTasks.find((bt) => bt.title === '地点Tab发展文档')
    const createdSub = state.subtasks.find((sub) => sub.id === applied.subtaskId)
    expect(createdBt?.defaultEngine).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })
    expect(createdSub?.engine).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })
    expect(createdSub?.runs[0]?.engine).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })
  })
})
