import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { resolveNextSpareVisible } from '../../renderer/src/components/orchestration-board/orchestration-board-display'
import {
  assembleRequirementSeedWithGumi,
  assembleSubtaskForBigTaskWithGumi
} from './orchestration-board-gumi'
import { pickStagingClassifierModels } from './orchestration-board-staging-classify-llm'
import { pickTetoModelCandidates, runTetoMemoryDistill } from './orchestration-board-teto'
import { syncTetoDistillToL2Note } from './orchestration-board-teto-memory'

function createFixture(basicMemoryRoot: string): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    memory: {
      ...base.memory,
      basicMemoryRoot
    },
    vocaloidRoster: base.vocaloidRoster.map((bot) => {
      if (bot.role === 'intake') {
        return {
          ...bot,
          defaultEngine: { agent: 'trae', model: 'deepseek-v4.1-flash', effort: 'max' }
        }
      }
      if (bot.role === 'memory') {
        return {
          ...bot,
          defaultEngine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' }
        }
      }
      return bot
    }),
    requirements: [
      {
        id: 'req-place-tab',
        name: 'place-tab',
        repoName: 'local_review_sdd',
        branch: 'feat/profile-location-tab',
        worktreePath: '/tmp/ws/place-tab',
        worktreeId: null,
        assignedBotId: 'bot-yuki',
        constraints: ['严禁未授权推送 master'],
        autoNamingPending: false,
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-qa',
        requirementId: 'req-place-tab',
        title: 'QA回归与口径验收',
        topology: 'dag',
        defaultEngine: { agent: 'trae', model: 'glm-5.4', effort: 'max' },
        slots: [],
        pinnedFacts: ['客态空清单口径待确认', '合并自旧大任务：临时硬拼串'],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration-board GUMI, Teto and BigTaskHeaderCard hysteresis', () => {
  it('prioritizes GUMI fast flash model over Miku for staging classification', () => {
    const state = createFixture('/tmp/unused')
    const candidates = pickStagingClassifierModels(state)
    expect(candidates[0]).toEqual({ cli: 'traecli', model: 'deepseek-v4.1-flash' })
    expect(pickTetoModelCandidates(state)[0]).toEqual({
      cli: 'codex',
      model: 'llmbox/gemini-4-neon'
    })
  })

  it('assembles noisy long input via GUMI and preserves raw notes for big-task intake', async () => {
    const state = createFixture('/tmp/unused')
    const seed = await assembleRequirementSeedWithGumi(
      state,
      '<p>@_user_1 线上报 500，个人页地点清单 Tab 客态空清单展示异常，需要今天定位修复</p>\nhttps://example.com/prd',
      {
        runLlm: async () =>
          JSON.stringify({
            requirementName: '地点清单Tab',
            bigTaskTitle: '客态空清单修复',
            subtaskTitle: '修复客态空清单报错与展示异常',
            summary: '排查个人页地点清单客态空清单 500 报错并补齐兜底态。'
          })
      }
    )
    expect(seed.assembledBy).toBe('gumi')
    expect(seed.requirementName).toBe('地点清单Tab')
    expect(seed.subtaskTitle).toBe('修复客态空清单报错与展示异常')

    const assembled = await assembleSubtaskForBigTaskWithGumi(
      state,
      {
        bigTaskId: 'bt-qa',
        rawTitle: '<p>@_user_1 帮忙看下这个 PPE 刷数后客态 saved_places_hint 为什么还是空的呀</p>',
        rawNotes: '第一行群聊转发\n第二行日志显示 saved_places_hint=empty，期望返回新刷入地点'
      },
      {
        runLlm: async () =>
          JSON.stringify({
            title: '排查PPE刷数后客态hint为空',
            summary: '定位刷数完成后客态请求 saved_places_hint 仍返回空值的原因。',
            acceptanceHint: 'PPE 客态实测返回新增地点且无缓存脏数据'
          })
      }
    )
    expect(assembled.assembledBy).toBe('gumi')
    expect(assembled.title).toBe('排查PPE刷数后客态hint为空')
    expect(assembled.notes).toContain('[GUMI 装配摘要]')
    expect(assembled.notes).toContain('saved_places_hint=empty')
  })

  it('distills pinnedFacts with Teto while preserving concurrent user additions and syncing single L2 note', async () => {
    const memoryRoot = await mkdtemp(join(tmpdir(), 'orca-teto-memory-'))
    try {
      let state = createFixture(memoryRoot)
      const result = await runTetoMemoryDistill(
        undefined,
        {
          kind: 'complete_subtask',
          requirementId: 'req-place-tab',
          targetBigTaskId: 'bt-qa',
          sourceTitle: '校验客态空清单口径',
          sourceSeq: 46,
          sourceNotes: '已在 PPE 复验客态隐藏空清单',
          sessionId: 'sess-46'
        },
        {
          getState: async () => state,
          mutate: async (updater) => {
            state = updater(state)
            return state
          },
          readLastReply: async () => '已确认：客态不展示空清单，仅主态展示创建引导。',
          inspectWorktree: async () => ({ diffStat: '1 file changed, 12 insertions(+)' }),
          runLlm: async (prompt) => {
            expect(prompt).toContain('客态不展示空清单')
            // Simulate user manually adding a fact while Teto runs in background.
            state = {
              ...state,
              bigTasks: state.bigTasks.map((bt) =>
                bt.id === 'bt-qa'
                  ? { ...bt, pinnedFacts: [...bt.pinnedFacts, '用户并发手加的紧急约束'] }
                  : bt
              )
            }
            return JSON.stringify({
              pinnedFacts: ['客态不展示空清单，仅主态展示创建引导'],
              l2Bullets: ['[decision] 客态隐藏空地点清单，仅主态展示空态引导'],
              summary: '#46 完成客态空清单口径冻结并验证通过'
            })
          }
        }
      )

      expect(result.ok).toBe(true)
      expect(result.updatedPinnedFacts).toBe(true)
      expect(state.bigTasks[0]?.pinnedFacts).toEqual([
        '客态不展示空清单，仅主态展示创建引导',
        '用户并发手加的紧急约束'
      ])
      const expectedTitle = '活跃需求-local_review_sdd-feat-profile-location-tab'
      expect(result.l2NotePath).toBe(join(memoryRoot, 'worktrees', `${expectedTitle}.md`))
      const noteText = await readFile(result.l2NotePath!, 'utf8')
      expect(noteText).toContain(`title: ${expectedTitle}`)
      expect(noteText).toContain('- [decision] 客态隐藏空地点清单，仅主态展示空态引导')
      expect(noteText).toContain('#46 完成客态空清单口径冻结并验证通过')
    } finally {
      await rm(memoryRoot, { recursive: true, force: true })
    }
  })

  it('preserves both concurrent deliveries in the same branch note', async () => {
    const basicMemoryRoot = await mkdtemp(join(tmpdir(), 'orca-relay-l2-'))
    try {
      const requirement = createFixture(basicMemoryRoot).requirements[0]!
      const paths = await Promise.all(
        ['接入', '验收'].map((title) =>
          syncTetoDistillToL2Note({
            basicMemoryRoot,
            requirement,
            bigTaskTitle: title,
            sourceTitle: title,
            kind: 'complete_subtask',
            summary: title,
            l2Bullets: [`[decision] ${title}完成`]
          })
        )
      )
      expect(paths[0]).toEqual(paths[1])
      const saved = await readFile(paths[0]!, 'utf8')
      expect(saved).toContain('[decision] 接入完成')
      expect(saved).toContain('[decision] 验收完成')
    } finally {
      await rm(basicMemoryRoot, { recursive: true, force: true })
    }
  })

  it('keeps spare-content visibility stable across the hysteresis deadband', () => {
    // Collapsed stays collapsed up to 55px, expands at 56px.
    expect(resolveNextSpareVisible(false, 50)).toBe(false)
    expect(resolveNextSpareVisible(false, 55)).toBe(false)
    expect(resolveNextSpareVisible(false, 56)).toBe(true)
    // Expanded stays expanded down to 44px, collapses only below 44px.
    expect(resolveNextSpareVisible(true, 55)).toBe(true)
    expect(resolveNextSpareVisible(true, 48)).toBe(true)
    expect(resolveNextSpareVisible(true, 44)).toBe(true)
    expect(resolveNextSpareVisible(true, 43)).toBe(false)
  })
})
