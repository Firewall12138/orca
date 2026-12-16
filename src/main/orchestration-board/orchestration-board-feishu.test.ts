import { describe, expect, it, vi } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { LarkApiError, type LarkRestClient } from '../lark/lark-rest-client'
import type { LarkInboundMessageEvent } from '../lark/lark-ws-events'
import {
  formatMikuDispatchFeishuReply,
  isFeishuInboundAllowed,
  replyToFeishuOriginWithClient,
  resolveFeishuInboundRoute
} from './orchestration-board-feishu-policy'
import { parseFeishuInboundEvent } from './orchestration-board-feishu-parser'
import { applyMikuRouteDecision } from './orchestration-board-miku-routes'

function makeEvent(overrides: Partial<LarkInboundMessageEvent> = {}): LarkInboundMessageEvent {
  return {
    appId: 'cli_test',
    messageId: 'om_msg_1',
    chatId: 'oc_p2p_1',
    chatType: 'p2p',
    msgType: 'text',
    content: JSON.stringify({ text: '研究一下这个问题' }),
    senderOpenId: 'ou_owner',
    senderType: 'user',
    mentions: [],
    ...overrides
  }
}

describe('orchestration board Feishu bridge invariants', () => {
  it('scopes allowedChatIds to group chats while guarding p2p chats with allowedSenderOpenIds', () => {
    const policy = {
      allowedChatIds: ['oc_group_allowed'],
      allowedSenderOpenIds: ['ou_owner'],
      botOpenId: 'ou_bot_miku',
      botName: 'Miku'
    }
    const mikuMention = [{ key: '@_user_1', openId: 'ou_bot_miku', name: 'Miku' }]
    const otherMention = [{ key: '@_user_1', openId: 'ou_someone_else', name: '林姵瑩' }]

    expect(
      isFeishuInboundAllowed(
        { chatId: 'oc_p2p_any', chatType: 'p2p', senderOpenId: 'ou_owner' },
        policy
      )
    ).toEqual({ allowed: true })
    expect(
      isFeishuInboundAllowed(
        { chatId: 'oc_p2p_any', chatType: 'p2p', senderOpenId: 'ou_stranger' },
        policy
      )
    ).toEqual({ allowed: false, reason: 'sender_not_allowed' })
    expect(
      isFeishuInboundAllowed(
        {
          chatId: 'oc_group_other',
          chatType: 'group',
          senderOpenId: 'ou_owner',
          mentions: mikuMention
        },
        policy
      )
    ).toEqual({ allowed: false, reason: 'chat_not_allowed' })
    expect(
      isFeishuInboundAllowed(
        {
          chatId: 'oc_group_allowed',
          chatType: 'group',
          senderOpenId: 'ou_owner',
          mentions: []
        },
        policy
      )
    ).toEqual({ allowed: false, reason: 'bot_not_mentioned' })
    expect(
      isFeishuInboundAllowed(
        {
          chatId: 'oc_group_allowed',
          chatType: 'group',
          senderOpenId: 'ou_owner',
          mentions: otherMention
        },
        policy
      )
    ).toEqual({ allowed: false, reason: 'bot_not_mentioned' })
    expect(
      isFeishuInboundAllowed(
        {
          chatId: 'oc_group_allowed',
          chatType: 'group',
          senderOpenId: 'ou_owner',
          mentions: mikuMention
        },
        policy
      )
    ).toEqual({ allowed: true })
  })

  it('routes p2p instructions directly to Miku while holding pure p2p merge_forward messages in staging', () => {
    expect(
      resolveFeishuInboundRoute({
        chatType: 'p2p',
        defaultRoute: 'staging',
        parsed: { directMikuRequested: false, stagingOnlyRequested: false, isPureForward: true }
      })
    ).toBe('staging')

    expect(
      resolveFeishuInboundRoute({
        chatType: 'p2p',
        defaultRoute: 'staging',
        parsed: { directMikuRequested: false, stagingOnlyRequested: false, isPureForward: false }
      })
    ).toBe('miku')

    expect(
      resolveFeishuInboundRoute({
        chatType: 'p2p',
        defaultRoute: 'miku',
        parsed: { directMikuRequested: false, stagingOnlyRequested: true, isPureForward: false }
      })
    ).toBe('staging')

    expect(
      resolveFeishuInboundRoute({
        chatType: 'group',
        defaultRoute: 'staging',
        parsed: { directMikuRequested: false, stagingOnlyRequested: false, isPureForward: false }
      })
    ).toBe('staging')

    expect(
      resolveFeishuInboundRoute({
        chatType: 'group',
        defaultRoute: 'staging',
        parsed: { directMikuRequested: true, stagingOnlyRequested: false, isPureForward: false }
      })
    ).toBe('miku')
  })

  it('expands a quoted merge_forward parent message in chronological order when replying in p2p', async () => {
    const authedGet = vi.fn(async () => ({
      data: {
        items: [
          {
            message_id: 'om_fwd_parent',
            msg_type: 'merge_forward',
            create_time: '100',
            body: { content: 'Merged and Forwarded Message' }
          },
          {
            message_id: 'om_child_2',
            msg_type: 'text',
            create_time: '200',
            body: { content: JSON.stringify({ text: '是把单多地点补打星都下掉吗？' }) }
          },
          {
            message_id: 'om_child_1',
            msg_type: 'text',
            create_time: '150',
            body: { content: JSON.stringify({ text: '这个实验要是只想推多地点投稿怎么操作' }) }
          }
        ]
      }
    }))
    const client = {
      authedGet,
      downloadMessageResource: vi.fn()
    } as unknown as LarkRestClient

    const parsed = await parseFeishuInboundEvent(
      client,
      makeEvent({
        messageId: 'om_reply_cmd',
        parentId: 'om_fwd_parent',
        content: JSON.stringify({ text: '研究一下这个问题，改下packmaterial就行' })
      })
    )

    expect(parsed).not.toBeNull()
    expect(parsed?.title).toBe('研究一下这个问题，改下packmaterial就行')
    expect(parsed?.isPureForward).toBe(false)
    expect(parsed?.quotedMessageId).toBe('om_fwd_parent')
    expect(parsed?.body).toBe(
      [
        '研究一下这个问题，改下packmaterial就行',
        '',
        '[引用合并转发记录]',
        '这个实验要是只想推多地点投稿怎么操作',
        '是把单多地点补打星都下掉吗？'
      ].join('\n')
    )
  })

  it('loads the entire thread (root message + replies, excluding bot receipts) when mentioned in a group topic', async () => {
    const authedGet = vi.fn(async () => ({
      data: {
        items: [
          {
            message_id: 'om_root_topic',
            thread_id: 'omt_topic_1',
            msg_type: 'text',
            create_time: '100',
            sender: { id: 'ou_qa', sender_type: 'user' },
            body: { content: JSON.stringify({ text: '主楼：系统 list emoji 展示缺失，见截图' }) }
          }
        ]
      }
    }))
    const listMessages = vi.fn(async () => ({
      hasMore: false,
      items: [
        {
          messageId: 'om_reply_1',
          msgType: 'text',
          createTime: '200',
          senderId: 'ou_owner',
          senderType: 'user',
          bodyContent: JSON.stringify({
            text: '其余的自建list emoji是之前的存量数据，可以不用关注'
          })
        },
        {
          messageId: 'om_bot_receipt',
          msgType: 'text',
          createTime: '210',
          senderId: 'ou_bot_miku',
          senderType: 'app',
          bodyContent: JSON.stringify({
            text: '已收到并落入待办收件箱；如需立即调度可回复「直派」'
          })
        },
        {
          messageId: 'om_reply_2',
          msgType: 'text',
          createTime: '300',
          senderId: 'ou_owner',
          senderType: 'user',
          bodyContent: JSON.stringify({ text: '系统listemoji我会补上' })
        },
        {
          messageId: 'om_current_at',
          msgType: 'text',
          createTime: '400',
          senderId: 'ou_owner',
          senderType: 'user',
          bodyContent: JSON.stringify({ text: '@_user_1 帮我看下这个话题里的问题' })
        }
      ]
    }))
    const client = {
      authedGet,
      listMessages,
      downloadMessageResource: vi.fn()
    } as unknown as LarkRestClient

    const parsed = await parseFeishuInboundEvent(
      client,
      makeEvent({
        chatType: 'group',
        chatId: 'oc_group_allowed',
        messageId: 'om_current_at',
        rootId: 'om_root_topic',
        parentId: 'om_reply_2',
        threadId: 'omt_topic_1',
        content: JSON.stringify({ text: '@_user_1 帮我看下这个话题里的问题' }),
        mentions: [{ key: '@_user_1', openId: 'ou_bot_miku', name: 'Miku' }]
      }),
      'ou_bot_miku'
    )

    expect(listMessages).toHaveBeenCalledWith(
      expect.objectContaining({ containerId: 'omt_topic_1', containerIdType: 'thread' })
    )
    expect(parsed?.title).toBe('帮我看下这个话题里的问题')
    expect(parsed?.quotedMessageId).toBe('om_root_topic')
    expect(parsed?.body).toContain('[完整话题记录]')
    expect(parsed?.body).toContain('[话题主楼] 主楼：系统 list emoji 展示缺失，见截图')
    expect(parsed?.body).toContain('[话题回复] 其余的自建list emoji是之前的存量数据，可以不用关注')
    expect(parsed?.body).toContain('[话题回复] 系统listemoji我会补上')
    expect(parsed?.body).not.toContain('已收到并落入待办收件箱')
  })

  it('uses plain reply in p2p and falls back from replyInThread on group 4xx rejection', async () => {
    const p2pReply = vi.fn(async () => ({ messageId: 'om_r1' }))
    const p2pRes = await replyToFeishuOriginWithClient(
      { replyMessage: p2pReply },
      { appId: 'cli_1', chatId: 'oc_p2p', chatType: 'p2p', messageId: 'om_1' },
      '已受理'
    )
    expect(p2pRes).toEqual({ ok: true })
    expect(p2pReply).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'om_1', replyInThread: false })
    )

    const calls: boolean[] = []
    const groupReply = vi.fn(async (input: { replyInThread?: boolean }) => {
      calls.push(Boolean(input.replyInThread))
      if (input.replyInThread) {
        throw new LarkApiError({
          apiMessage: 'reply_in_thread not supported',
          httpStatus: 400,
          code: 230072,
          path: '/reply'
        })
      }
      return { messageId: 'om_r2' }
    })
    const groupRes = await replyToFeishuOriginWithClient(
      { replyMessage: groupReply },
      { appId: 'cli_1', chatId: 'oc_grp', chatType: 'group', messageId: 'om_2' },
      '已受理'
    )
    expect(groupRes).toEqual({ ok: true })
    expect(calls).toEqual([true, false])
  })

  it('formats clear Feishu receipts for Miku dispatch outcomes', () => {
    expect(
      formatMikuDispatchFeishuReply({
        outcome: 'enqueued_running',
        requirementId: 'req-1',
        requirementName: 'place-tab',
        bigTaskId: 'bt-1',
        bigTaskTitle: '主链路开发',
        subtaskId: 'sub-1',
        subtaskSeq: 41,
        stagingCardId: null,
        reason: 'ok',
        mikuNotified: false,
        mikuSessionId: null
      })
    ).toBe('已受理，归入「place-tab / 主链路开发」任务 #41，等待启动确认。')
  })

  it('sends a follow-up Feishu receipt when Miku applies an escalated route decision', async () => {
    const base = createInitialOrchestrationBoardState()
    let state: OrchestrationBoardState = {
      ...base,
      requirements: [
        {
          id: 'req-1',
          name: 'place-tab',
          worktreeId: 'wt-1',
          worktreePath: '/tmp/place-tab',
          repoName: 'local_review_sdd',
          branch: 'place-tab',
          assignedBotId: null,
          constraints: [],
          autoNamingPending: false,
          lastActiveAt: 1000,
          createdAt: 1000
        }
      ],
      bigTasks: [
        {
          id: 'bt-1',
          requirementId: 'req-1',
          title: '主链路开发',
          topology: 'dag' as const,
          defaultEngine: DEFAULT_ENGINE,
          slots: [
            {
              id: 'slot-1',
              label: '主对话 #1',
              kind: 'persistent' as const,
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
      ],
      stagingCards: [
        {
          id: 'stg-feishu-1',
          title: '研究打分下线方案',
          body: '研究一下这个问题',
          attachments: [],
          source: 'feishu' as const,
          requirementId: null,
          suggestion: null,
          classifying: false,
          feishuOrigin: {
            appId: 'cli_1',
            chatId: 'oc_p2p',
            chatType: 'p2p',
            messageId: 'om_orig_1'
          },
          createdAt: 1000
        }
      ]
    }
    const receipts: { messageId: string; text: string }[] = []
    const applied = await applyMikuRouteDecision(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToExistingSession: async () => ({ ok: false }),
        emitLaunchSubtask: () => undefined,
        onFeishuRouteApplied: async (origin, text) => {
          receipts.push({ messageId: origin.messageId, text })
        }
      },
      {
        stagingCardId: 'stg-feishu-1',
        action: 'create_subtask',
        requirementId: 'req-1',
        bigTaskId: 'bt-1',
        title: '评估单多地点打分下线与恢复'
      }
    )

    expect(applied.ok).toBe(true)
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.messageId).toBe('om_orig_1')
    expect(receipts[0]?.text).toContain('Miku 已完成识别，已归入「place-tab / 主链路开发」任务 #')
  })
})
