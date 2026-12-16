import { describe, expect, it, vi } from 'vitest'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import type {
  OrchestrationBoardState,
  StagingCard,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  buildStagingClassifyPrompt,
  classifyStagingCardRequirement,
  createStagingAutoClassifier,
  parseStagingClassifyJson,
  parseStagingClassifyResultJson
} from './orchestration-board-staging-classifier'
import { executeMikuDispatch } from './orchestration-board-miku'

function createBoardFixture(cards: StagingCard[] = []): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    requirements: [
      {
        id: 'req-multi-loc',
        name: 'feature-ttls-poi-multi-location',
        repoName: 'local_review_sdd',
        branch: 'feature-ttls-poi-multi-location',
        worktreePath: '/tmp/ws/multi-location',
        worktreeId: null,
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        createdAt: 1000,
        lastActiveAt: 1000
      },
      {
        id: 'req-place-tab',
        name: 'place-tab',
        repoName: 'local_review_sdd',
        branch: 'place-tab',
        worktreePath: '/tmp/ws/place-tab',
        worktreeId: null,
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        createdAt: 1000,
        lastActiveAt: 1000
      },
      {
        id: 'req-orca',
        name: 'Orca-自进化',
        repoName: 'Orca-自进化',
        branch: 'Orca-自进化',
        worktreePath: '/tmp/ws/orca',
        worktreeId: null,
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    stagingCards: cards
  }
}

function createCard(overrides: Partial<StagingCard> = {}): StagingCard {
  return {
    id: 'stg-1',
    title: '多地点投稿推全，单多地点打星下线并恢复转评',
    body: '这个实验要是只想推多地点投稿，打星还是回退到转评，怎么操作哇',
    attachments: [],
    source: 'feishu',
    requirementId: null,
    suggestion: null,
    classifying: true,
    feishuOrigin: null,
    createdAt: 2000,
    ...overrides
  }
}

describe('orchestration-board-staging-classifier', () => {
  it('short-circuits on high-confidence exact requirement match without invoking LLM', async () => {
    const state = createBoardFixture()
    const runLlm =
      vi.fn<
        (
          s: OrchestrationBoardState,
          c: Pick<StagingCard, 'title' | 'body'>
        ) => Promise<StagingSuggestion | null>
      >()
    const suggestion = await classifyStagingCardRequirement(
      state,
      { title: 'place-tab 敏感词拦截修复', body: '排查 place-tab 敏感词问题' },
      { runLlm }
    )
    expect(suggestion?.requirementId).toBe('req-place-tab')
    expect(runLlm).not.toHaveBeenCalled()
  })

  it('delegates Chinese semantic card to LLM when keyword rules do not hit high confidence', async () => {
    const state = createBoardFixture()
    const runLlm = vi.fn().mockResolvedValue({
      requirementId: 'req-multi-loc',
      requirementName: 'feature-ttls-poi-multi-location',
      confidence: 0.91,
      reason: '多地点投稿与打星逻辑对应 multi-location 特性分支'
    } satisfies StagingSuggestion)
    const suggestion = await classifyStagingCardRequirement(
      state,
      {
        title: '这个实验要是只想推多地点投稿，打星还是回退到转评',
        body: '单地点和多地点打分功能不推全，恢复原链路转评'
      },
      { runLlm }
    )
    expect(runLlm).toHaveBeenCalledTimes(1)
    expect(suggestion?.requirementId).toBe('req-multi-loc')
    expect(buildStagingClassifyPrompt(state, createCard())).toContain(
      'feature-ttls-poi-multi-location'
    )
  })

  it('parses strict JSON and rejects unknown requirementId or low confidence', () => {
    const { requirements } = createBoardFixture()
    expect(
      parseStagingClassifyJson(
        JSON.stringify({
          matched: true,
          requirementId: 'req-multi-loc',
          confidence: 0.88,
          reason: '多地点投稿匹配 multi-location'
        }),
        requirements
      )
    ).toEqual({
      requirementId: 'req-multi-loc',
      requirementName: 'feature-ttls-poi-multi-location',
      confidence: 0.88,
      reason: '多地点投稿匹配 multi-location'
    })
    expect(
      parseStagingClassifyJson(
        JSON.stringify({ matched: true, requirementId: 'req-ghost', confidence: 0.9, reason: 'x' }),
        requirements
      )
    ).toBeNull()
    expect(
      parseStagingClassifyJson(
        JSON.stringify({
          matched: true,
          requirementId: 'req-multi-loc',
          confidence: 0.4,
          reason: 'x'
        }),
        requirements
      )
    ).toBeNull()
  })

  it('deduplicates in-flight classification and applies suggestion with zero-teleport', async () => {
    let state = createBoardFixture([createCard({ id: 'stg-dedup', classifying: true })])
    let resolveClassify!: (value: StagingSuggestion | null) => void
    const classify = vi.fn(
      () =>
        new Promise<StagingSuggestion | null>((resolve) => {
          resolveClassify = resolve
        })
    )
    const controller = createStagingAutoClassifier({
      getState: async () => state,
      mutate: async (updater) => {
        state = updater(state)
        return state
      },
      classify
    })

    controller.handleState(state)
    controller.handleState(state)
    await vi.waitFor(() => expect(classify).toHaveBeenCalledTimes(1))

    resolveClassify({
      requirementId: 'req-multi-loc',
      requirementName: 'feature-ttls-poi-multi-location',
      confidence: 0.9,
      reason: '多地点投稿语义命中'
    })
    await vi.waitFor(() => expect(state.stagingCards[0]?.classifying).toBe(false))
    expect(state.stagingCards[0]?.requirementId).toBeNull()
    expect(state.stagingCards[0]?.suggestion?.requirementId).toBe('req-multi-loc')
  })

  it('does not overwrite card if user manually assigned it while classification was in flight', async () => {
    let state = createBoardFixture([createCard({ id: 'stg-race', classifying: true })])
    let resolveClassify!: (value: StagingSuggestion | null) => void
    const classify = vi.fn(
      () =>
        new Promise<StagingSuggestion | null>((resolve) => {
          resolveClassify = resolve
        })
    )
    const controller = createStagingAutoClassifier({
      getState: async () => state,
      mutate: async (updater) => {
        state = updater(state)
        return state
      },
      classify
    })

    controller.handleState(state)
    await vi.waitFor(() => expect(classify).toHaveBeenCalledTimes(1))

    // User manually assigns to place-tab while LLM is still running.
    state = {
      ...state,
      stagingCards: state.stagingCards.map((c) =>
        c.id === 'stg-race' ? { ...c, requirementId: 'req-place-tab', classifying: false } : c
      )
    }
    resolveClassify({
      requirementId: 'req-multi-loc',
      requirementName: 'feature-ttls-poi-multi-location',
      confidence: 0.85,
      reason: 'late result'
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(state.stagingCards[0]?.requirementId).toBe('req-place-tab')
    expect(state.stagingCards[0]?.suggestion).toBeNull()
  })

  it('sweeps unclassified cards once on startup without looping on genuinely unmatched cards', async () => {
    let state = createBoardFixture([
      createCard({
        id: 'stg-unmatched',
        title: '买咖啡',
        body: '下午三点点瑞幸',
        classifying: false
      })
    ])
    const classify = vi.fn().mockResolvedValue(null)
    const controller = createStagingAutoClassifier({
      getState: async () => state,
      mutate: async (updater) => {
        state = updater(state)
        return state
      },
      classify
    })

    await controller.sweepUnclassified()
    await vi.waitFor(() => expect(classify).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(state.stagingCards[0]?.classifying).toBe(false))

    // Second sweep on identical unmatched card should skip re-running LLM.
    await controller.sweepUnclassified()
    await new Promise((r) => setTimeout(r, 20))
    expect(classify).toHaveBeenCalledTimes(1)
  })

  it('cleans noisy title/summary and strictly skips cards with pendingMiku=true', async () => {
    const parsed = parseStagingClassifyResultJson(
      JSON.stringify({
        matched: true,
        requirementId: 'req-multi-loc',
        confidence: 0.92,
        cleanTitle: '<p>多地点投稿推全与打星下线</p>',
        summary: '推全多地点投稿与多POI锚点，下线单多地点补打分并恢复单地点转评。',
        reason: '命中 multi-location 特性分支'
      }),
      createBoardFixture().requirements
    )
    expect(parsed?.cleanTitle).toBe('多地点投稿推全与打星下线')
    expect(parsed?.summary).toContain('推全多地点投稿')

    let state = createBoardFixture([
      createCard({ id: 'stg-miku', classifying: true, pendingMiku: true }),
      createCard({ id: 'stg-gumi', classifying: true, pendingMiku: false })
    ])
    const classify = vi.fn().mockResolvedValue(parsed)
    const controller = createStagingAutoClassifier({
      getState: async () => state,
      mutate: async (updater) => {
        state = updater(state)
        return state
      },
      classify
    })

    controller.handleState(state)
    await controller.sweepUnclassified()
    await vi.waitFor(() => expect(state.stagingCards[1]?.classifying).toBe(false))
    expect(classify).toHaveBeenCalledTimes(1)
    expect(state.stagingCards[0]?.pendingMiku).toBe(true)
    expect(state.stagingCards[1]?.title).toBe('多地点投稿推全与打星下线')
    expect(state.stagingCards[1]?.summary).toContain('推全多地点投稿')
    expect(state.stagingCards[1]?.body).toContain('这个实验要是只想推多地点投稿')
  })

  it('relays GUMI pre-triage hint into Miku triage and marks pendingMiku on escalation', async () => {
    let state = createBoardFixture([
      createCard({
        id: 'stg-relay',
        classifying: false,
        summary: '推全多地点投稿并恢复单地点转评',
        suggestion: {
          requirementId: 'req-multi-loc',
          requirementName: 'feature-ttls-poi-multi-location',
          confidence: 0.91,
          reason: '多地点投稿命中 multi-location'
        }
      })
    ])
    const runStrongTriage = vi.fn().mockResolvedValue({
      action: 'escalate_miku',
      requirementId: null,
      bigTaskId: null,
      targetSubtaskId: null,
      title: '多地点投稿方案',
      domainTags: [],
      scopeSummary: '',
      confidence: 0.5,
      reason: '需要进一步确认'
    })
    const sendToMikuBot = vi.fn().mockResolvedValue({ ok: true, sessionId: 'sess-miku' })

    const result = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot,
        sendToExistingSession: async () => ({ ok: true }),
        emitLaunchSubtask: () => undefined,
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage
      },
      {
        title: '多地点投稿推全与打星下线',
        text: '请分析如何推进',
        stagingCardId: 'stg-relay'
      }
    )

    expect(result.outcome).toBe('miku_triage')
    expect(runStrongTriage).toHaveBeenCalledWith(
      expect.objectContaining({
        gumiHint: expect.objectContaining({
          requirementId: 'req-multi-loc',
          summary: '推全多地点投稿并恢复单地点转评'
        })
      })
    )
    expect(sendToMikuBot).toHaveBeenCalledWith(
      expect.stringContaining('GUMI 预分流参考'),
      expect.any(Array)
    )
    expect(state.stagingCards[0]?.pendingMiku).toBe(true)
    expect(state.stagingCards[0]?.classifying).toBe(false)
  })

  it('immediately starts subtask without bouncing to staging when preferredRequirementId has a single empty target', async () => {
    let state = createBoardFixture([
      createCard({
        id: 'stg-assigned',
        title: '多地点投稿推全，打分回退转评',
        requirementId: 'req-multi-loc',
        classifying: false
      })
    ])
    const runStrongTriage = vi.fn()
    const emitLaunchSubtask = vi.fn()

    const result = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession: async () => ({ ok: true }),
        emitLaunchSubtask,
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage
      },
      {
        title: '多地点投稿推全，打分回退转评',
        text: '推全多地点投稿并恢复单地点转评',
        stagingCardId: 'stg-assigned',
        preferredRequirementId: 'req-multi-loc',
        emitLaunchEvent: true
      }
    )

    expect(result.outcome).toBe('enqueued_running')
    expect(result.requirementId).toBe('req-multi-loc')
    expect(runStrongTriage).not.toHaveBeenCalled()
    expect(emitLaunchSubtask).toHaveBeenCalledTimes(1)
    expect(state.stagingCards).toHaveLength(0)
    expect(state.subtasks).toHaveLength(1)
    expect(state.subtasks[0]?.status).toBe('running')
  })

  it('clears stale closed hot-slot sessionId and falls back to fresh tab launch when sendToExistingSession fails', async () => {
    let state = createBoardFixture([
      createCard({
        id: 'stg-closed-slot',
        title: '多地点投稿推全，打分回退转评',
        requirementId: 'req-multi-loc',
        classifying: false
      })
    ])
    state = {
      ...state,
      bigTasks: [
        {
          id: 'bt-multi',
          requirementId: 'req-multi-loc',
          title: '主链路开发',
          topology: 'dag',
          defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
          slots: [
            {
              id: 'slot-dead',
              label: '主对话 #1',
              kind: 'persistent',
              busySubtaskId: null,
              sessionId: 'closed-session-id',
              tabId: 'agent-session:closed-session-id',
              engine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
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
    const emitLaunchSubtask = vi.fn()
    const result = await executeMikuDispatch(
      {
        getState: async () => state,
        replaceState: async (next) => {
          state = next
          return next
        },
        sendToMikuBot: vi.fn(),
        sendToExistingSession: async () => ({ ok: false, error: '原热槽位绑定会话已关闭' }),
        emitLaunchSubtask,
        mikuRoutesDir: '/tmp/orca-miku-routes-test',
        runStrongTriage: vi.fn()
      },
      {
        title: '多地点投稿推全，打分回退转评',
        text: '推全多地点投稿并恢复单地点转评',
        stagingCardId: 'stg-closed-slot',
        preferredRequirementId: 'req-multi-loc',
        emitLaunchEvent: true
      }
    )

    expect(result.outcome).toBe('enqueued_running')
    expect(result.deliveredInMain).toBe(false)
    expect(emitLaunchSubtask).toHaveBeenCalledTimes(1)
    expect(state.bigTasks[0]?.slots[0]?.sessionId).toBeNull()
    expect(state.bigTasks[0]?.slots[0]?.tabId).toBeNull()
    expect(state.subtasks[0]?.runs[0]?.sessionId).toBeNull()
  })
})
