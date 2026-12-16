import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import type {
  OrchestrationBoardState,
  StagingCard
} from '../../shared/orchestration-board/orchestration-board-types'
import {
  assembleRequirementSeedWithGumi,
  assembleSubtaskForBigTaskWithGumi
} from './orchestration-board-gumi'
import {
  gumiTriageItemUid,
  recordGumiStagingClassification
} from './orchestration-board-gumi-activity'
import {
  diffStagingCardFeedback,
  recordGumiStagingFeedback
} from './orchestration-board-gumi-feedback'
import {
  appendGumiTriageLog,
  readGumiMemoryHints,
  recordGumiRoutingMemory,
  upsertGumiRoutingMemoryText
} from './orchestration-board-gumi-memory'
import { buildStagingClassifyPrompt } from './orchestration-board-staging-classify-llm'
import { createStagingAutoClassifier } from './orchestration-board-staging-classifier'

const tempDirs: string[] = []

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-gumi-memory-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

function createBoardFixture(cards: StagingCard[] = []): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  const defaultEngine = { agent: 'codex' as const, model: 'gpt-6.2', effort: 'medium' as const }
  return {
    ...base,
    requirements: [
      {
        id: 'req-place-tab',
        name: 'place-tab',
        repoName: 'tiktok_life_service',
        branch: 'feat/place-tab',
        worktreePath: '/tmp/place-tab',
        worktreeId: 'wt-place-tab',
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        lastActiveAt: 1,
        createdAt: 1
      },
      {
        id: 'req-multi-loc',
        name: 'feature-ttls-poi-multi-location',
        repoName: 'tiktok_life_service',
        branch: 'feature-ttls-poi-multi-location',
        worktreePath: '/tmp/multi-loc',
        worktreeId: 'wt-multi-loc',
        assignedBotId: null,
        autoNamingPending: false,
        constraints: [],
        lastActiveAt: 2,
        createdAt: 2
      }
    ],
    bigTasks: [
      {
        id: 'bt-1',
        requirementId: 'req-place-tab',
        title: '地点Tab文档与设计',
        topology: 'dag',
        defaultEngine,
        pinnedFacts: ['地点Tab只影响个人页'],
        slots: [],
        order: 0,
        createdAt: 1,
        updatedAt: 1
      }
    ],
    stagingCards: cards
  }
}

function createCard(overrides: Partial<StagingCard> = {}): StagingCard {
  return {
    id: 'stg-1',
    title: '新开大任务编写地点Tab发展文档',
    body: '参考飞书文档撰写地点Tab发展方向',
    summary: '撰写地点Tab发展方向文档',
    attachments: [],
    source: 'local',
    requirementId: null,
    suggestion: {
      requirementId: 'req-place-tab',
      requirementName: 'place-tab',
      confidence: 0.78,
      reason: '明确提及地点Tab及其发展方向'
    },
    classifying: false,
    feishuOrigin: null,
    createdAt: 1000,
    ...overrides
  }
}

describe('GUMI memory & visible record closure', () => {
  it('upserts routing rules in MEMORY.md, replaces conflicting clue rules, and preserves owner facts', () => {
    const initial = [
      '# Memory',
      '',
      'One line per fact, newest first. Longer notes go in memory/<topic>.md.',
      '- 2026-12-10 主人偏好短标题不超过 18 字'
    ].join('\n')

    const afterAccept = upsertGumiRoutingMemoryText(initial, {
      clue: '地点Tab发展文档',
      actualReqName: 'place-tab',
      kind: 'accepted',
      at: Date.UTC(2026, 11, 15, 8, 0)
    })
    expect(afterAccept).toContain('[分拣规则] 「地点Tab发展文档」→ 需求「place-tab」（已采纳）')
    expect(afterAccept).toContain('主人偏好短标题不超过 18 字')

    const afterCorrect = upsertGumiRoutingMemoryText(afterAccept, {
      clue: '地点Tab发展文档',
      actualReqName: 'feature-ttls-poi-multi-location',
      suggestedReqName: 'place-tab',
      kind: 'corrected',
      at: Date.UTC(2026, 11, 15, 9, 0)
    })
    expect(afterCorrect).toContain(
      '[分拣纠偏] 「地点Tab发展文档」应归属需求「feature-ttls-poi-multi-location」（原建议「place-tab」不适用）'
    )
    expect(afterCorrect).not.toContain('（已采纳）')
    expect(afterCorrect).toContain('主人偏好短标题不超过 18 字')
  })

  it('prioritizes corrections when reading hints and injects them into triage & assemble prompts', async () => {
    const homeDir = await makeTempHome()
    await recordGumiRoutingMemory(
      {
        clue: '地点Tab发展文档',
        actualReqName: 'place-tab',
        kind: 'accepted',
        at: Date.UTC(2026, 11, 15, 8, 0)
      },
      { homeDir }
    )
    await recordGumiRoutingMemory(
      {
        clue: '多地点转评恢复',
        actualReqName: 'feature-ttls-poi-multi-location',
        suggestedReqName: 'place-tab',
        kind: 'corrected',
        at: Date.UTC(2026, 11, 15, 8, 5)
      },
      { homeDir }
    )

    const hints = await readGumiMemoryHints({ homeDir })
    expect(hints[0]).toContain('[分拣纠偏]')
    expect(hints[1]).toContain('[分拣规则]')

    const state = createBoardFixture()
    const classifyPrompt = buildStagingClassifyPrompt(
      state,
      { title: '多地点转评问题', body: '恢复单地点转评展示' },
      hints
    )
    expect(classifyPrompt).toContain('GUMI 历史沉淀记忆')
    expect(classifyPrompt).toContain('多地点转评恢复')

    let capturedSeedPrompt = ''
    await assembleRequirementSeedWithGumi(
      state,
      '请帮我把多地点转评恢复需求整理成一个完整的新需求和首条可执行小任务骨架',
      {
        gumiHomeDir: homeDir,
        runLlm: async (prompt) => {
          capturedSeedPrompt = prompt
          return JSON.stringify({
            requirementName: '多地点转评',
            bigTaskTitle: '转评恢复',
            subtaskTitle: '恢复单地点转评展示',
            summary: '修复多地点上线后单地点转评缺失问题'
          })
        }
      }
    )
    expect(capturedSeedPrompt).toContain('GUMI 历史沉淀记忆')
    expect(capturedSeedPrompt).toContain('多地点转评恢复')

    const logAfterSeed = await readFile(join(homeDir, 'memory', 'triage-log.md'), 'utf8')
    expect(logAfterSeed).toContain('[需求装配]')
    expect(logAfterSeed).toContain('多地点转评')

    let capturedSubtaskPrompt = ''
    await assembleSubtaskForBigTaskWithGumi(
      state,
      {
        bigTaskId: 'bt-1',
        rawTitle: '编写地点Tab发展方向规划文档并补齐参考飞书链接与里程碑',
        rawNotes: '详见飞书文档 https://example.com/doc/place-tab，先整理现状与演进阶段'
      },
      {
        gumiHomeDir: homeDir,
        runLlm: async (prompt) => {
          capturedSubtaskPrompt = prompt
          return JSON.stringify({
            title: '编写地点Tab发展规划文档',
            summary: '参考飞书文档梳理现状与演进阶段',
            acceptanceHint: '文档包含现状问题与分阶段目标'
          })
        }
      }
    )
    expect(capturedSubtaskPrompt).toContain('GUMI 历史沉淀记忆')
    const logAfterSubtask = await readFile(join(homeDir, 'memory', 'triage-log.md'), 'utf8')
    expect(logAfterSubtask).toContain('[小任务装配]')
    expect(logAfterSubtask).toContain('编写地点Tab发展规划文档')
  })

  it('writes newest-first triage logs and invokes classifier onClassified callback', async () => {
    const homeDir = await makeTempHome()
    await appendGumiTriageLog('[分拣] 旧记录', { homeDir, at: Date.UTC(2026, 11, 15, 8, 0) })

    let state = createBoardFixture([
      createCard({ id: 'stg-cb', classifying: true, suggestion: null })
    ])
    const controller = createStagingAutoClassifier({
      getState: async () => state,
      mutate: async (updater) => {
        state = updater(state)
        return state
      },
      classify: vi.fn().mockResolvedValue({
        suggestion: {
          requirementId: 'req-place-tab',
          requirementName: 'place-tab',
          confidence: 0.85,
          reason: '命中地点Tab'
        },
        cleanTitle: '编写地点Tab发展文档',
        summary: '梳理地点Tab未来发展方向'
      }),
      onClassified: (info) => recordGumiStagingClassification({ ...info, homeDir })
    })

    controller.handleState(state)
    await vi.waitFor(() => expect(state.stagingCards[0]?.classifying).toBe(false))
    await vi.waitFor(async () => {
      const log = await readFile(join(homeDir, 'memory', 'triage-log.md'), 'utf8')
      expect(log).toContain('编写地点Tab发展文档')
    })

    const log = await readFile(join(homeDir, 'memory', 'triage-log.md'), 'utf8')
    expect(log.indexOf('编写地点Tab发展文档')).toBeLessThan(log.indexOf('旧记录'))
  })

  it('detects accepted, corrected, manual, direct-dispatch, and deleted card resolutions', () => {
    const cardAccepted = createCard({ id: 'c-acc' })
    const cardCorrected = createCard({ id: 'c-cor', title: '多地点锚点修复' })
    const cardManual = createCard({ id: 'c-man', title: '补充指标监控', suggestion: null })
    const cardDeleted = createCard({ id: 'c-del', title: '误粘贴的废消息' })
    const cardDirect = createCard({ id: 'c-dir', title: '直接开工的地点Tab卡片' })

    const prev = createBoardFixture([
      cardAccepted,
      cardCorrected,
      cardManual,
      cardDeleted,
      cardDirect
    ])
    const next: OrchestrationBoardState = {
      ...prev,
      stagingCards: [
        { ...cardAccepted, requirementId: 'req-place-tab' },
        { ...cardCorrected, requirementId: 'req-multi-loc' },
        { ...cardManual, requirementId: 'req-place-tab' }
      ],
      archive: [
        {
          id: 'arch-del-1',
          kind: 'deleted_staging',
          title: cardDeleted.title,
          reason: '用户删除待办',
          targetId: null,
          targetLabel: null,
          archivedAt: 2000,
          snapshot: { stagingCard: cardDeleted }
        }
      ],
      subtasks: [
        {
          id: 'sub-new',
          seq: 1,
          requirementId: 'req-place-tab',
          bigTaskId: 'bt-1',
          title: cardDirect.title,
          notes: cardDirect.body,
          attachments: [],
          status: 'running',
          engine: { agent: 'codex', model: 'gpt-6.2', effort: 'medium' },
          slotId: null,
          queueOrder: 0,
          runs: [],
          activeRunId: null,
          externalWaitId: null,
          diffStat: null,
          question: null,
          replyDraft: null,
          feishuOrigin: null,
          createdAt: 2000,
          updatedAt: 2000
        }
      ]
    }

    const events = diffStagingCardFeedback(prev, next)
    const byId = new Map(events.map((e) => [e.cardId, e]))
    expect(byId.get('c-acc')?.kind).toBe('accepted')
    expect(byId.get('c-cor')?.kind).toBe('corrected')
    expect(byId.get('c-cor')?.actualReqName).toBe('feature-ttls-poi-multi-location')
    expect(byId.get('c-man')?.kind).toBe('manual')
    expect(byId.get('c-del')?.kind).toBe('deleted')
    expect(byId.get('c-dir')?.kind).toBe('accepted')
    expect(byId.get('c-dir')?.actualReqName).toBe('place-tab')
  })

  it('persists feedback to MEMORY.md, triage-log.md, and closes GUMI Bot Item on resolution', async () => {
    const homeDir = await makeTempHome()
    const items = new Map<string, { uid: string; status: string; title: string }>()
    const storeMock = {
      get: vi.fn(async (uid: string) => items.get(uid) ?? null),
      add: vi.fn(async (input: { uid: string; status: string; title: string }) => {
        items.set(input.uid, { uid: input.uid, status: input.status, title: input.title })
        return { uid: input.uid, eventId: 1, created: true }
      }),
      set: vi.fn(async () => ({ uid: 'x', eventId: 2 })),
      comment: vi.fn(async () => ({ uid: 'x', eventId: 3 })),
      close: vi.fn(async (uid: string, to: string) => {
        const existing = items.get(uid)
        if (existing) {
          existing.status = to
        }
        return { uid, eventId: 4 }
      })
    }
    const changed = vi.fn()
    const fakeRuntime = {
      bots: {
        enabled: () => false,
        list: () => [{ id: 'bot-gumi', name: 'GUMI', folder: 'gumi' }]
      },
      botItems: {
        chatRootOf: (id: string) => id,
        store: () => storeMock,
        changed
      }
    } as unknown as Parameters<typeof recordGumiStagingClassification>[0]['runtime']

    await recordGumiStagingClassification({
      cardId: 'stg-flow',
      originalTitle: '地点Tab文档',
      finalTitle: '编写地点Tab发展文档',
      body: '整理地点Tab方向',
      summary: '梳理地点Tab演进文档',
      suggestion: {
        requirementId: 'req-place-tab',
        requirementName: 'place-tab',
        confidence: 0.81,
        reason: '命中地点Tab'
      },
      runtime: fakeRuntime,
      homeDir
    })
    expect(storeMock.add).toHaveBeenCalledTimes(1)
    expect(items.get(gumiTriageItemUid('stg-flow'))?.status).toBe('planned')

    await recordGumiStagingFeedback(
      {
        cardId: 'stg-flow',
        cardTitle: '编写地点Tab发展文档',
        cardSummary: '梳理地点Tab演进文档',
        kind: 'corrected',
        suggestedReqName: 'place-tab',
        actualReqId: 'req-multi-loc',
        actualReqName: 'feature-ttls-poi-multi-location'
      },
      { runtime: fakeRuntime, homeDir }
    )

    expect(storeMock.comment).toHaveBeenCalledTimes(1)
    expect(storeMock.close).toHaveBeenCalledWith(
      gumiTriageItemUid('stg-flow'),
      'done',
      expect.stringContaining('feature-ttls-poi-multi-location'),
      expect.objectContaining({ kind: 'bot', botId: 'bot-gumi' })
    )
    expect(changed).toHaveBeenCalled()

    const memoryContent = await readFile(join(homeDir, 'MEMORY.md'), 'utf8')
    expect(memoryContent).toContain('[分拣纠偏]')
    expect(memoryContent).toContain('feature-ttls-poi-multi-location')
    const logContent = await readFile(join(homeDir, 'memory', 'triage-log.md'), 'utf8')
    expect(logContent).toContain('[纠偏]')
  })
})
