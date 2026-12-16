import { describe, expect, it } from 'vitest'
import { chatPaneKey, structuredAgentSessionTabId } from '../agent-session/view/chat-pane-address'
import { DEFAULT_ENGINE } from './orchestration-board-defaults'
import { boardWithPersistentSlot, enqueueBoundSubtask } from './orchestration-session.test-fixture'
import {
  isDashboardCardBoundToBoard,
  reconcileSubtasksWithLiveSessions,
  type LiveSessionProjectionCard
} from './orchestration-session-projection'
import {
  completeSubtaskAndPromoteNext,
  enqueueSubtaskInBigTask,
  triggerUrgentParallelSlot
} from './orchestration-slot-scheduler'
import {
  moveSubtaskAcrossBigTasks,
  promoteWaitingHeadIfSlotIdle,
  transitionSubtaskStatus
} from './orchestration-board-transitions'
import type { OrchestrationBoardState } from './orchestration-board-types'
import { forkInstruction, queueInstruction } from './orchestration-instructions'
import { assembleSubtaskLaunchPrompt } from './orchestration-board-prompt'
import { appendTurnToSubtask } from './orchestration-routing-mutations'

describe('orchestration live session projection', () => {
  it('recognizes bound structured sessions via paneKey even when legacy agent-session: tabId was saved', () => {
    const sid = 'dfeca50a-77a9-456d-a772-e6d1c8d7c184'
    const state = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '任务 #37', now: 2000 },
      sid,
      `agent-session:${sid}`
    ).state

    const liveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey(sid),
      tabId: structuredAgentSessionTabId(sid),
      worktreeId: 'wt-1',
      dotState: 'done',
      bucket: 'done',
      finishedAt: 2500
    }
    expect(isDashboardCardBoundToBoard(state, liveCard)).toBe(true)
  })

  it('auto-promotes FIFO waiting task when bound session finishes and repairs legacy tabId', () => {
    const sid = 'sess-main-1'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '任务 #37', now: 2000 },
      sid,
      `agent-session:${sid}`
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务 #38',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })

    const liveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey(sid),
      tabId: structuredAgentSessionTabId(sid),
      worktreeId: 'wt-1',
      dotState: 'done',
      bucket: 'done',
      finishedAt: 2500
    }

    const projected = reconcileSubtasksWithLiveSessions(second.state, [liveCard], new Set(), 2600)
    expect(projected.changed).toBe(true)
    expect(projected.promotedSubtaskIds).toEqual([second.subtask.id])
    expect(projected.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe(
      'reviewing'
    )
    const promoted = projected.state.subtasks.find((s) => s.id === second.subtask.id)!
    expect(promoted.status).toBe('running')
    expect(promoted.slotId).toBe('slot-1')
    expect(promoted.runs[0]?.sessionId).toBeNull()
    expect(projected.state.subtasks.find((s) => s.id === first.subtask.id)?.runs[0]?.tabId).toBe(
      structuredAgentSessionTabId(sid)
    )

    // Guard: immediately re-running projection with stale finishedAt < promoted.startedAt must NOT prematurely settle #38.
    const guardPass = reconcileSubtasksWithLiveSessions(
      projected.state,
      [liveCard],
      new Set(),
      2650
    )
    expect(guardPass.promotedSubtaskIds).toEqual([])
    expect(guardPass.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe('running')
  })

  it('moves task to awaiting_reply when session asks a question without promoting waiting queue', () => {
    const sid = 'sess-ask-1'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      {
        bigTaskId: 'bt-1',
        title: '需确认方案',
        now: 2000
      },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '排队任务',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })

    const liveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey(sid),
      tabId: structuredAgentSessionTabId(sid),
      worktreeId: 'wt-1',
      dotState: 'waiting',
      bucket: 'attention',
      finishedAt: null,
      askSummary: '是否继续执行方案 A？'
    }
    const projected = reconcileSubtasksWithLiveSessions(second.state, [liveCard], new Set(), 2200)
    expect(projected.promotedSubtaskIds).toEqual([])
    const updatedFirst = projected.state.subtasks.find((s) => s.id === first.subtask.id)!
    expect(updatedFirst.status).toBe('awaiting_reply')
    expect(updatedFirst.question?.prompt).toBe('是否继续执行方案 A？')
    expect(projected.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe('waiting')
  })

  it('respects autoAdvanceQueue=false by moving finished task to reviewing and freeing slot until manual completion', () => {
    const sid = 'sess-manual-1'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null, false),
      { bigTaskId: 'bt-1', title: '任务A', now: 2000 },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务B',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })
    const liveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey(sid),
      tabId: structuredAgentSessionTabId(sid),
      worktreeId: 'wt-1',
      dotState: 'done',
      bucket: 'done',
      finishedAt: 2500
    }
    const projected = reconcileSubtasksWithLiveSessions(second.state, [liveCard], new Set(), 2600)
    expect(projected.promotedSubtaskIds).toEqual([])
    expect(projected.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe(
      'reviewing'
    )
    expect(projected.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()
    expect(projected.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe('waiting')

    // Manual completion on reviewing task still promotes waiting head into the freed persistent slot.
    const manualDone = completeSubtaskAndPromoteNext(
      projected.state,
      first.subtask.id,
      undefined,
      2700
    )
    expect(manualDone.promotedSubtaskId).toBe(second.subtask.id)
    expect(manualDone.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe(
      'running'
    )
  })

  it('reclaims temporary urgent slot when its session finishes', () => {
    const mainSid = 'sess-main-2'
    const urgentSid = 'sess-urgent-1'
    const first = enqueueSubtaskInBigTask(
      boardWithPersistentSlot(mainSid, structuredAgentSessionTabId(mainSid)),
      { bigTaskId: 'bt-1', title: '主任务', now: 2000 }
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '加急任务',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })
    const urgent = triggerUrgentParallelSlot(second.state, {
      subtaskId: second.subtask.id,
      now: 2200
    })
    const boundUrgent: OrchestrationBoardState = {
      ...urgent.state,
      bigTasks: urgent.state.bigTasks.map((bt) => ({
        ...bt,
        slots: bt.slots.map((s) =>
          s.id === urgent.tempSlot.id
            ? { ...s, sessionId: urgentSid, tabId: structuredAgentSessionTabId(urgentSid) }
            : s
        )
      }))
    }
    const liveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey(urgentSid),
      tabId: structuredAgentSessionTabId(urgentSid),
      worktreeId: 'wt-1',
      dotState: 'done',
      bucket: 'done',
      finishedAt: 2500
    }
    const projected = reconcileSubtasksWithLiveSessions(boundUrgent, [liveCard], new Set(), 2600)
    expect(projected.state.bigTasks[0]!.slots).toHaveLength(1)
    expect(projected.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe(
      'reviewing'
    )
  })

  it('reactivates reviewing task back to running on native follow-up without cross-activating older hot-slot tasks', () => {
    const hotSid = 'sess-hot-shared'
    const independentSid = 'sess-38-independent'
    const first = enqueueSubtaskInBigTask(
      boardWithPersistentSlot(hotSid, structuredAgentSessionTabId(hotSid)),
      { bigTaskId: 'bt-1', title: '任务 #37', now: 2000 }
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务 #40',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })
    const done37 = completeSubtaskAndPromoteNext(second.state, first.subtask.id, undefined, 2200)
    const reviewing40 = reconcileSubtasksWithLiveSessions(
      done37.state,
      [
        {
          paneKey: chatPaneKey(hotSid),
          tabId: structuredAgentSessionTabId(hotSid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500
        }
      ],
      new Set(),
      2600
    ).state

    const with38: OrchestrationBoardState = {
      ...reviewing40,
      subtasks: [
        ...reviewing40.subtasks,
        {
          id: 'st-38',
          seq: 38,
          requirementId: 'req-1',
          bigTaskId: 'bt-1',
          title: 'placetab测试任务',
          status: 'reviewing',
          engine: DEFAULT_ENGINE,
          slotId: null,
          queueOrder: 0,
          runs: [
            {
              id: 'run-38-1',
              engine: DEFAULT_ENGINE,
              triggerKind: 'urgent_fork',
              sessionId: independentSid,
              tabId: structuredAgentSessionTabId(independentSid),
              startedAt: 2300,
              endedAt: 2550,
              summary: '加急临时并发'
            }
          ],
          activeRunId: 'run-38-1',
          externalWaitId: null,
          diffStat: null,
          question: null,
          replyDraft: null,
          feishuOrigin: null,
          attachments: [],
          notes: '',
          createdAt: 2300,
          updatedAt: 2550
        }
      ]
    }

    const reactivated = reconcileSubtasksWithLiveSessions(
      with38,
      [
        {
          paneKey: chatPaneKey(hotSid),
          tabId: structuredAgentSessionTabId(hotSid),
          worktreeId: 'wt-1',
          dotState: 'working',
          bucket: 'active',
          finishedAt: null
        },
        {
          paneKey: chatPaneKey(independentSid),
          tabId: structuredAgentSessionTabId(independentSid),
          worktreeId: 'wt-1',
          dotState: 'working',
          bucket: 'active',
          finishedAt: null
        }
      ],
      new Set(),
      3000
    )

    expect(reactivated.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe('done')
    expect(reactivated.state.subtasks.find((s) => s.id === second.subtask.id)?.status).toBe(
      'running'
    )
    expect(reactivated.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBe(second.subtask.id)
    const sub38 = reactivated.state.subtasks.find((s) => s.id === 'st-38')!
    expect(sub38.status).toBe('running')
    expect(sub38.slotId).toBeTruthy()
    expect(reactivated.state.bigTasks[0]!.slots).toHaveLength(2)
  })

  it('does not auto-mark done on Stop/interrupt and releases slot if live session disappears', () => {
    const sid = 'sess-stop-1'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '任务A', now: 2000 },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务B',
      now: 2100
    })
    const runId = first.subtask.activeRunId!

    const stopped = reconcileSubtasksWithLiveSessions(
      second.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'idle',
          bucket: 'idle',
          finishedAt: null
        }
      ],
      new Set([runId]),
      2500
    )
    expect(stopped.promotedSubtaskIds).toEqual([])
    expect(stopped.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe(
      'awaiting_reply'
    )
    expect(stopped.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()

    const vanished = reconcileSubtasksWithLiveSessions(second.state, [], new Set([runId]), {
      seenLiveRunIds: new Set([runId]),
      now: 2500
    })
    expect(vanished.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe('blocked')
    expect(vanished.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()
  })

  describe('inline relay', () => {
    const initial = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '飞书接入', notes: '初始操作', now: 1000 },
      'owner',
      'tab'
    )
    const id = initial.subtask.id
    const one = {
      id: 'q1',
      title: '补图',
      text: '核对图片',
      createdAt: 1010,
      feishuOrigin: null,
      attachments: [{ id: 'img', kind: 'image' as const, name: 'a.png', mimeType: 'image/png' }]
    }
    const two = {
      ...one,
      id: 'q2',
      title: '验证回执',
      text: '验证回执',
      createdAt: 1020,
      attachments: []
    }
    const state = queueInstruction(queueInstruction(initial.state, id, one), id, two)
    const card: LiveSessionProjectionCard = {
      paneKey: chatPaneKey('owner'),
      tabId: 'tab',
      worktreeId: 'wt-1',
      dotState: 'done',
      bucket: 'done',
      finishedAt: 1500,
      lastAgentMessage: '结果 VALUE-4397'
    }

    it('consumes once on the same card and session and includes the previous handoff only on cold fallback', () => {
      const next = reconcileSubtasksWithLiveSessions(state, [card], new Set(), 1600)
      expect(next.promotedSubtaskIds).toEqual([id])
      expect(next.state.nextSeq).toBe(initial.state.nextSeq)
      expect(next.state.subtasks).toHaveLength(1)
      const sub = next.state.subtasks[0]!
      expect(sub.pendingInstructions).toEqual([two])
      expect(sub.runs[0]).toMatchObject({ endedAt: 1600, resultPreview: '结果 VALUE-4397' })
      expect(sub.runs[1]).toMatchObject({
        sessionId: 'owner',
        instruction: one,
        awaitingDispatch: true
      })
      const input = {
        state: next.state,
        subtask: sub,
        bigTask: state.bigTasks[0]!,
        requirement: state.requirements[0]!
      }
      expect(assembleSubtaskLaunchPrompt(input)).toContain('VALUE-4397')
      const hot = assembleSubtaskLaunchPrompt({ ...input, continuingSession: true })
      expect(hot).toContain('核对图片')
      expect(hot).not.toContain('初始操作')
      expect(hot).not.toContain('验证回执')
      const repeat = reconcileSubtasksWithLiveSessions(next.state, [card], new Set(), 1700)
      expect(repeat.promotedSubtaskIds).toEqual([])
      expect(repeat.state.subtasks[0]!.pendingInstructions).toEqual([two])
      const restart = reconcileSubtasksWithLiveSessions(next.state, [], new Set(), 25000)
      expect(restart.state.subtasks[0]!.status).toBe('blocked')
      expect(restart.state.subtasks[0]!.runs[1]!.instruction).toEqual(one)
    })

    it.each([
      { verdict: 'interrupted' },
      { verdict: 'unconfirmed' },
      { verdict: 'failed' },
      { lastAgentMessage: '请确认下一步' },
      { lastAgentMessage: '验证失败，产物未生成。' },
      { lastAgentMessage: '' }
    ])('keeps the whole queue on an unclean finish: %o', (patch) => {
      const next = reconcileSubtasksWithLiveSessions(
        state,
        [{ ...card, ...patch }],
        new Set(),
        1600
      )
      expect(next.promotedSubtaskIds).toEqual([])
      expect(['awaiting_reply', 'blocked']).toContain(next.state.subtasks[0]!.status)
      expect(next.state.subtasks[0]!.pendingInstructions).toEqual([one, two])
    })

    it('forks just the selected instruction without changing the active run', () => {
      const fork = forkInstruction(state, id, one.id, { now: 1300 })!
      expect(fork.state.subtasks[0]!.pendingInstructions).toEqual([two])
      expect(fork.state.subtasks[0]!.activeRunId).toBe(initial.subtask.activeRunId)
      expect(fork.subtask.attachments).toEqual(one.attachments)
      expect(fork.subtask.runs[0]!.sessionId).toBeNull()
      expect(forkInstruction(fork.state, id, one.id, {})).toBeNull()
    })

    it('waits for manual confirmation when disabled and does not bypass a blocked legacy child', () => {
      const paused = reconcileSubtasksWithLiveSessions(
        { ...state, autoAdvanceQueue: false },
        [card],
        new Set(),
        1600
      )
      expect(paused.promotedSubtaskIds).toEqual([])
      expect(
        completeSubtaskAndPromoteNext(paused.state, id, undefined, 1700).promotedSubtaskId
      ).toBe(id)
      const child = enqueueSubtaskInBigTask(paused.state, {
        bigTaskId: 'bt-1',
        title: 'legacy',
        blockedBySubtaskId: id
      })
      const appended = appendTurnToSubtask(child.state, {
        subtaskId: child.subtask.id,
        note: '补充'
      })
      expect(appended.reusedSlot).toBeNull()
      expect(appended.subtask.status).toBe('waiting')
    })
  })

  it('marks never-seen closed/stale session as blocked and clears dead slot binding instead of reviewing', () => {
    const deadSid = 'sess-closed-zombie'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '多地点投稿推全', now: 2000 },
      deadSid,
      `agent-session:${deadSid}`
    )
    const otherLiveCard: LiveSessionProjectionCard = {
      paneKey: chatPaneKey('sess-other-active'),
      tabId: structuredAgentSessionTabId('sess-other-active'),
      worktreeId: 'wt-other',
      dotState: 'working',
      bucket: 'active',
      finishedAt: null
    }
    const projected = reconcileSubtasksWithLiveSessions(first.state, [otherLiveCard], new Set(), {
      seenLiveRunIds: new Set(),
      missingGraceMs: 20_000,
      now: 25_000
    })
    const updated = projected.state.subtasks.find((s) => s.id === first.subtask.id)!
    expect(updated.status).toBe('blocked')
    expect(updated.question?.prompt).toContain('未成功启动')
    const slot = projected.state.bigTasks[0]!.slots[0]!
    expect(slot.busySubtaskId).toBeNull()
    expect(slot.sessionId).toBeNull()
    expect(slot.tabId).toBeNull()
  })

  it('routes reply-to-confirm gating messages like 请回复「确认」以同步放行 into awaiting_reply', () => {
    const sid = 'sess-confirm-43'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: 'profile API 实验拦截跳转地点tab', now: 2000 },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const longReply = `${'方案背景与排查细节：'.repeat(30)}\n\n请回复「确认」以同步放行：1) profile-feature-workflow 执行计划与技术方案；2) 改完后直接提交推送 profile_api + favorite_api，并创建共用 BITS 开发任务及准备 ppe_all_profile_location 环境（如需主态也加 <= 480300 请一并说明）。`
    const projected = reconcileSubtasksWithLiveSessions(
      first.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500,
          lastAgentMessage: longReply
        }
      ],
      new Set([first.subtask.activeRunId!]),
      2600
    )
    const updated = projected.state.subtasks.find((s) => s.id === first.subtask.id)!
    expect(updated.status).toBe('awaiting_reply')
    expect(updated.question?.prompt).toContain('请回复「确认」以同步放行')
  })

  it('detects opening confirmation gate and pre-challenge questions even when reply ends with a non-question challenge section', () => {
    const sid = 'sess-challenge-42'
    const first = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '多地点投稿推全，打分回退转评', now: 2000 },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const replyWithTrailingChallenge = [
      '**执行结果**',
      '已完成 poi_api 热修，列出完整方案待你一句话确认后即刻创建调试态实验。',
      '...',
      '国家范围是按 [' + "'id', 'jp', 'us'" + '] 还是按 QA 测试号国家扩充？',
      '---',
      '**审慎挑战**',
      '1. pack_material 停在 PPE集群规格配置原子 等待人工点击确认。',
      '2. 注意不要新开独立层，放在同一流量层 1165054。',
      '3. 测试号与旧白名单互斥。'
    ].join('\n')
    const projected = reconcileSubtasksWithLiveSessions(
      first.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500,
          lastAgentMessage: replyWithTrailingChallenge
        }
      ],
      new Set([first.subtask.activeRunId!]),
      2600
    )
    const updated = projected.state.subtasks.find((s) => s.id === first.subtask.id)!
    expect(updated.status).toBe('awaiting_reply')
    expect(updated.question?.prompt).toContain('待你一句话确认后即刻创建')
  })

  it('keeps board->session transitions synchronized across drag, cross-BigTask moves, and slot promotion', () => {
    const sid = 'sess-board-1'
    const base = boardWithPersistentSlot(sid, structuredAgentSessionTabId(sid))
    base.bigTasks.push({
      ...base.bigTasks[0]!,
      id: 'bt-2',
      title: '第二个大任务',
      slots: [{ ...base.bigTasks[0]!.slots[0]!, id: 'slot-2', sessionId: null, tabId: null }]
    })
    const first = enqueueSubtaskInBigTask(base, { bigTaskId: 'bt-1', title: '任务1', now: 2000 })
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '任务2',
      blockedBySubtaskId: first.subtask.id,
      now: 2100
    })

    const toReview = transitionSubtaskStatus(second.state, first.subtask.id, 'reviewing', 2200)
    expect(toReview.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()

    const startWaiting = transitionSubtaskStatus(toReview.state, second.subtask.id, 'running', 2300)
    expect(startWaiting.needsDispatch).toBe(true)
    expect(startWaiting.needsUrgentFallback).toBe(false)
    expect(startWaiting.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBe(second.subtask.id)

    const moved = moveSubtaskAcrossBigTasks(
      startWaiting.state,
      second.subtask.id,
      'bt-2',
      'running',
      2400
    )
    expect(moved.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()
    expect(moved.state.bigTasks[1]!.slots[0]!.busySubtaskId).toBe(second.subtask.id)
    expect(moved.needsDispatch).toBe(true)

    const waitingOnly = transitionSubtaskStatus(
      moved.state,
      first.subtask.id,
      'waiting',
      2500
    ).state
    const promoted = promoteWaitingHeadIfSlotIdle(waitingOnly, 'bt-1', 2600)
    expect(promoted.promotedSubtaskId).toBe(first.subtask.id)
    expect(promoted.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBe(first.subtask.id)
  })

  it('heals ghost running subtasks with no bound session or run back to waiting head without disturbing fresh launches', () => {
    const base = boardWithPersistentSlot(null, null)
    const template = enqueueSubtaskInBigTask(base, {
      bigTaskId: 'bt-1',
      title: '未启动',
      now: 1000
    }).subtask
    const unbound = { ...template, slotId: null, runs: [], activeRunId: null }
    const ghostState: OrchestrationBoardState = {
      ...base,
      subtasks: [
        { ...unbound, id: 'st-ghost', seq: 8, status: 'running' },
        {
          ...unbound,
          id: 'st-queued',
          seq: 11,
          status: 'waiting',
          queueOrder: 1,
          createdAt: 1100,
          updatedAt: 1100
        }
      ]
    }

    const healed = reconcileSubtasksWithLiveSessions(ghostState, [], new Set(), 2000)
    expect(healed.changed).toBe(true)
    const healedGhost = healed.state.subtasks.find((s) => s.id === 'st-ghost')!
    const queued = healed.state.subtasks.find((s) => s.id === 'st-queued')!
    expect(healedGhost.status).toBe('waiting')
    expect(healedGhost.queueOrder).toBe(1)
    expect(queued.queueOrder).toBe(2)

    // Freshly enqueued task holding its slot before sessionId arrives must NOT be demoted.
    const fresh = enqueueSubtaskInBigTask(boardWithPersistentSlot(null, null), {
      bigTaskId: 'bt-1',
      title: '刚启动的新任务',
      now: 2000
    })
    const freshPass = reconcileSubtasksWithLiveSessions(fresh.state, [], new Set(), 2500)
    expect(freshPass.state.subtasks.find((s) => s.id === fresh.subtask.id)?.status).toBe('running')
  })

  it('syncs mid-chat provider and model switches back to the board subtask, active run, and bound slot', () => {
    const sid = 'sess-switch-36'
    const base = boardWithPersistentSlot(null, null)
    const enqueued = enqueueBoundSubtask(
      base,
      {
        bigTaskId: 'bt-1',
        title: '真机联调飞书派单',
        engine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'max', contextSize: 'max' },
        now: 2000
      },
      sid,
      structuredAgentSessionTabId(sid)
    )

    const projected = reconcileSubtasksWithLiveSessions(
      enqueued.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'working',
          bucket: 'active',
          finishedAt: null,
          agentType: 'codex',
          model: 'llmbox/gemini-4-neon'
        }
      ],
      new Set(),
      2500
    )

    expect(projected.changed).toBe(true)
    const sub = projected.state.subtasks.find((s) => s.id === enqueued.subtask.id)!
    expect(sub.engine.agent).toBe('codex')
    expect(sub.engine.model).toBe('llmbox/gemini-4-neon')
    expect(sub.runs[0]?.engine.agent).toBe('codex')
    expect(sub.runs[0]?.engine.model).toBe('llmbox/gemini-4-neon')
    expect(projected.state.bigTasks[0]?.slots[0]?.engine.agent).toBe('codex')
    expect(projected.state.bigTasks[0]?.slots[0]?.engine.model).toBe('llmbox/gemini-4-neon')
  })

  it('routes unfinished next-step plans, failures, and questions to attention instead of done/reviewing while keeping normal deliveries in reviewing', () => {
    const sid = 'sess-premature-36'
    const base = boardWithPersistentSlot(null, null)
    const first = enqueueBoundSubtask(
      base,
      {
        bigTaskId: 'bt-1',
        title: '排查并修复 Miku 飞书私聊无响应',
        now: 2000
      },
      sid,
      structuredAgentSessionTabId(sid)
    )
    const second = enqueueSubtaskInBigTask(first.state, {
      bigTaskId: 'bt-1',
      title: '排队任务',
      now: 2100
    })

    // Premature stop after diagnosis announcing next steps (exact #36 bug case).
    const premature = reconcileSubtasksWithLiveSessions(
      second.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500,
          lastAgentMessage:
            '已完成排查，定位到 Miku 在飞书私聊里完全无响应的 5 处断点。\n接下来我会在 /Users/bytedance/Documents/orca 中一并修复上述 5 点、补齐单测，并通过 lint/typecheck、打包与签名校验。'
        }
      ],
      new Set(),
      2600
    )
    expect(premature.promotedSubtaskIds).toEqual([])
    const subPremature = premature.state.subtasks.find((s) => s.id === first.subtask.id)!
    expect(subPremature.status).toBe('awaiting_reply')
    expect(subPremature.question?.prompt).toContain('尚未完成修复')
    expect(premature.state.bigTasks[0]!.slots[0]!.busySubtaskId).toBeNull()

    // Failure verdict routes to blocked (Attention column) without promoting queue.
    const failed = reconcileSubtasksWithLiveSessions(
      second.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500,
          verdict: 'failure',
          lastAgentMessage: '构建失败：缺少依赖'
        }
      ],
      new Set(),
      2600
    )
    expect(failed.promotedSubtaskIds).toEqual([])
    expect(failed.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe('blocked')

    // Genuine completed delivery with install instruction settles to reviewing (NOT done, NOT attention).
    const delivered = reconcileSubtasksWithLiveSessions(
      first.state,
      [
        {
          paneKey: chatPaneKey(sid),
          tabId: structuredAgentSessionTabId(sid),
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 2500,
          verdict: 'success',
          lastAgentMessage:
            '已完成上述 5 点修复并通过单测与签名校验。请你 Cmd+Q 退出当前 Orca 后执行安装脚本生效。喵'
        }
      ],
      new Set(),
      2600
    )
    expect(delivered.state.subtasks.find((s) => s.id === first.subtask.id)?.status).toBe(
      'reviewing'
    )
  })
})
