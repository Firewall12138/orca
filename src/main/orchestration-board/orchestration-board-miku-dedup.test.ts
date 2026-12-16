import { describe, expect, it, vi } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import {
  findAbsorbedFeishuStagingCard,
  isFeishuForwardAlreadyHandled
} from './orchestration-board-feishu-policy'
import { FeishuInboundCoalescer } from './orchestration-board-feishu-coalesce'
import { executeMikuDispatch } from './orchestration-board-miku'

const FORWARD_BODY =
  '前情提要：这次我们的地点tab功能上线后，会同步下架地点收藏tab，因此原先跳转到地点收藏的那些入口在点击后都会跳转到我们的地点tab首页，需要统一适配入口跳转与埋点上报。'

function createTwinTaskFixture(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    nextSeq: 44,
    requirements: [
      {
        id: 'req-place-tab',
        name: 'place-tab',
        repoName: 'local_review_sdd',
        branch: 'place-tab',
        worktreePath: '/tmp/ws/place-tab',
        worktreeId: 'wt-place-tab',
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-api',
        requirementId: 'req-place-tab',
        title: '接口功能、地图与敏感词修复',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [
          {
            id: 'slot-1',
            label: '主槽',
            kind: 'persistent',
            busySubtaskId: 'st-43',
            sessionId: 'sess-43',
            tabId: 'structured-agent-session-sess-43',
            engine: DEFAULT_ENGINE,
            lastUsedAt: 2000
          }
        ],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 2000
      }
    ],
    subtasks: [
      {
        id: 'st-43',
        seq: 43,
        requirementId: 'req-place-tab',
        bigTaskId: 'bt-api',
        title: 'profile API 实验拦截跳转地点tab',
        status: 'running',
        engine: DEFAULT_ENGINE,
        slotId: 'slot-1',
        queueOrder: 0,
        runs: [
          {
            id: 'run-43',
            engine: DEFAULT_ENGINE,
            triggerKind: 'initial',
            sessionId: 'sess-43',
            tabId: 'structured-agent-session-sess-43',
            startedAt: 2000,
            endedAt: null,
            summary: '启动'
          }
        ],
        activeRunId: 'run-43',
        externalWaitId: null,
        diffStat: null,
        question: null,
        replyDraft: null,
        feishuOrigin: {
          appId: 'cli_1',
          chatId: 'oc_p2p',
          chatType: 'p2p',
          messageId: 'om_reply_2',
          rootId: 'om_fwd_1',
          senderOpenId: 'ou_user'
        },
        attachments: [],
        notes: `这个问题只需要改一下 profile API 拦截跳转到地点tab。\n\n[引用合并转发记录]\n${FORWARD_BODY}`,
        createdAt: 2000,
        updatedAt: 2000
      }
    ],
    stagingCards: [
      {
        id: 'stg-fwd-orphan',
        title: '地点收藏tab下架与入口跳转讨论',
        body: FORWARD_BODY,
        attachments: [],
        source: 'feishu',
        requirementId: null,
        suggestion: null,
        classifying: false,
        feishuOrigin: {
          appId: 'cli_1',
          chatId: 'oc_p2p',
          chatType: 'p2p',
          messageId: 'om_fwd_1',
          senderOpenId: 'ou_user'
        },
        createdAt: 1990
      }
    ]
  }
}

describe('Feishu forward + reply dedup (prevents twin #43 + #44)', () => {
  it('keeps an additional image when the message text is already in the thread', async () => {
    let state = createTwinTaskFixture()
    const image = { id: 'img', kind: 'image' as const, name: 'new.png', mimeType: 'image/png' }
    await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (value) => (state = value),
        sendToMikuBot: vi.fn(),
        sendToExistingSession: async () => ({ ok: true }),
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test'
      },
      {
        text: FORWARD_BODY,
        source: 'feishu',
        attachments: [image],
        feishuOrigin: { ...state.subtasks[0]!.feishuOrigin!, messageId: 'new-image' }
      }
    )
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.pendingInstructions?.[0]).toMatchObject({
      attachments: [image],
      feishuOrigin: { messageId: 'new-image' }
    })
  })

  it('keeps local board changes made while an asynchronous routing decision is pending', async () => {
    let state = createTwinTaskFixture()
    await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (value) => (state = value),
        sendToMikuBot: vi.fn(),
        sendToExistingSession: async () => ({ ok: true }),
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage: async () => {
          state = {
            ...state,
            stagingCards: [...state.stagingCards, { ...state.stagingCards[0]!, id: 'local' }]
          }
          return null
        }
      },
      { text: 'place-tab 核对验收', preferredRequirementId: 'req-place-tab' }
    )
    expect(state.stagingCards.some((card) => card.id === 'local')).toBe(true)
    expect(state.subtasks).toHaveLength(2)
  })

  it('absorbs parent forward card via rootId and blocks out-of-order duplicate forward arrival', () => {
    const state = createTwinTaskFixture()
    const absorbed = findAbsorbedFeishuStagingCard(state.stagingCards, { rootId: 'om_fwd_1' })
    expect(absorbed?.id).toBe('stg-fwd-orphan')
    expect(isFeishuForwardAlreadyHandled(state, 'om_fwd_1')).toBe(true)
    expect(isFeishuForwardAlreadyHandled(state, 'om_brand_new')).toBe(false)
  })

  it('deduplicates orphaned Feishu forward dispatch into #43 without creating #44 or re-sending prompt', async () => {
    let state = createTwinTaskFixture()
    const runStrongTriage = vi.fn()
    const sendToExistingSession = vi.fn()

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession,
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage
      },
      {
        title: '地点收藏tab下架与入口跳转讨论',
        text: FORWARD_BODY,
        source: 'feishu',
        stagingCardId: 'stg-fwd-orphan',
        feishuOrigin: state.stagingCards[0]!.feishuOrigin
      }
    )

    expect(res.subtaskSeq).toBe(43)
    expect(state.subtasks).toHaveLength(1)
    expect(state.stagingCards).toHaveLength(0)
    expect(runStrongTriage).not.toHaveBeenCalled()
    expect(sendToExistingSession).not.toHaveBeenCalled()
  })

  it('queues a follow-up in the same Feishu thread without replacing the active run or double sending', async () => {
    let state = createTwinTaskFixture()
    const runStrongTriage = vi.fn()
    const sendToExistingSession = vi.fn().mockResolvedValue({ ok: true })

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession,
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage
      },
      {
        title: '补充埋点枚举要求',
        text: '另外记得把 change_profile_tab 的地点tab枚举也一起补上',
        source: 'feishu',
        feishuOrigin: {
          appId: 'cli_1',
          chatId: 'oc_p2p',
          chatType: 'p2p',
          messageId: 'om_reply_3',
          rootId: 'om_fwd_1',
          senderOpenId: 'ou_user'
        }
      }
    )

    expect(res.outcome).toBe('appended_waiting')
    expect(res.subtaskSeq).toBe(43)
    expect(state.subtasks).toHaveLength(1)
    expect(runStrongTriage).not.toHaveBeenCalled()
    expect(state.subtasks[0]?.activeRunId).toBe('run-43')
    expect(state.subtasks[0]?.pendingInstructions).toMatchObject([
      {
        id: 'om_reply_3',
        text: '另外记得把 change_profile_tab 的地点tab枚举也一起补上'
      }
    ])
    expect(sendToExistingSession).not.toHaveBeenCalled()
  })

  it('deduplicates short quoted nudge replies against an already-running Feishu task (#46 regression)', async () => {
    let state = createTwinTaskFixture()
    const sendToExistingSession = vi.fn().mockResolvedValue({ ok: true })
    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession,
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage: vi.fn()
      },
      {
        title: '帮我刷点数',
        text: `<p>帮我刷点数</p>\n\n[引用原消息]\n${FORWARD_BODY}`,
        source: 'feishu',
        feishuOrigin: {
          appId: 'cli_1',
          chatId: 'oc_p2p',
          chatType: 'p2p',
          messageId: 'om_nudge_3',
          rootId: 'om_fwd_1',
          senderOpenId: 'ou_user'
        }
      }
    )

    expect(res.subtaskSeq).toBe(43)
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.runs).toHaveLength(1)
    expect(sendToExistingSession).not.toHaveBeenCalled()
  })

  it('holds p2p top-level message for 30s and coalesces a quote/reply within the window into one dispatch', async () => {
    vi.useFakeTimers()
    try {
      const flushed: string[] = []
      const coalescer = new FeishuInboundCoalescer({
        topLevelDelayMs: 30_000,
        replyFlushDelayMs: 5_000,
        onFlush: async (payload) => {
          flushed.push(payload.card.id)
        }
      })
      const baseCard = createTwinTaskFixture().stagingCards[0]!
      coalescer.schedule({
        chatId: 'oc_p2p',
        route: 'miku',
        card: { ...baseCard, id: 'stg-1' },
        feishuOrigin: { appId: 'cli_1', chatId: 'oc_p2p', chatType: 'p2p', messageId: 'om_fwd_1' },
        meta: { chatType: 'p2p', isPureForward: false },
        delayKind: 'top_level'
      })

      await vi.advanceTimersByTimeAsync(11_000)
      expect(flushed).toEqual([])
      const matched = coalescer.matchPendingForCoalesce('oc_p2p', ['om_fwd_1'])
      expect(matched?.isExplicitQuote).toBe(true)

      coalescer.schedule({
        chatId: 'oc_p2p',
        route: 'miku',
        card: { ...baseCard, id: 'stg-merged' },
        feishuOrigin: {
          appId: 'cli_1',
          chatId: 'oc_p2p',
          chatType: 'p2p',
          messageId: 'om_reply_2',
          rootId: 'om_fwd_1'
        },
        meta: { chatType: 'p2p', isPureForward: false },
        messageIds: ['om_fwd_1'],
        delayKind: 'reply'
      })

      await vi.advanceTimersByTimeAsync(4_900)
      expect(flushed).toEqual([])
      await vi.advanceTimersByTimeAsync(200)
      expect(flushed).toEqual(['stg-merged'])
      coalescer.clear()
    } finally {
      vi.useRealTimers()
    }
  })

  it('deduplicates pasted identical long context even without Feishu message IDs', async () => {
    let state = createTwinTaskFixture()
    const runStrongTriage = vi.fn()

    const res = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession: vi.fn().mockResolvedValue({ ok: true }),
        emitLaunchSubtask: vi.fn(),
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage
      },
      {
        title: '重复转发',
        text: FORWARD_BODY,
        preferredRequirementId: 'req-place-tab'
      }
    )

    expect(res.subtaskSeq).toBe(43)
    expect(state.subtasks).toHaveLength(1)
    expect(runStrongTriage).not.toHaveBeenCalled()
  })
})
