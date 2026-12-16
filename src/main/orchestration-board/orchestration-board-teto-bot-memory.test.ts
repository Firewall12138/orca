import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import {
  compressSubtaskMergeWithTeto,
  pickTetoFastCompressModels,
  runTetoMemoryDistill
} from './orchestration-board-teto'
import { readTetoMemoryHints, upsertTetoMemoryText } from './orchestration-board-teto-bot-memory'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

function createBoardFixture(basicMemoryRoot: string): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    memory: {
      ...base.memory,
      basicMemoryRoot
    },
    agentCatalog: [
      {
        id: 'trae',
        label: 'TRAE',
        available: true,
        models: [
          {
            id: 'deepseek-v4.1-flash',
            label: 'DeepSeek-V4.1-Flash',
            efforts: ['low', 'high'],
            defaultEffort: 'high'
          },
          { id: 'glm-5.4', label: 'GLM-5.4', efforts: ['low', 'high'], defaultEffort: 'high' }
        ]
      },
      {
        id: 'codex',
        label: 'Codex',
        available: true,
        models: [
          {
            id: 'llmbox/gemini-4-neon',
            label: 'Gemini-4-Neon',
            efforts: ['low', 'high'],
            defaultEffort: 'high'
          }
        ]
      }
    ],
    vocaloidRoster: base.vocaloidRoster.map((bot) =>
      bot.role === 'memory'
        ? {
            ...bot,
            defaultEngine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' }
          }
        : bot
    ),
    requirements: [
      {
        id: 'req-evo',
        name: 'Orca-自进化',
        repoName: 'FeishuSddBridge',
        branch: 'main',
        worktreePath: '/tmp/ws/orca-evo',
        worktreeId: null,
        assignedBotId: 'bot-vflower',
        constraints: [],
        autoNamingPending: false,
        createdAt: 1000,
        lastActiveAt: 1000
      }
    ],
    bigTasks: [
      {
        id: 'bt-board',
        requirementId: 'req-evo',
        title: '编排看板与桌面浮窗自进化',
        topology: 'dag',
        defaultEngine: { agent: 'codex', model: 'llmbox/gemini-4-neon', effort: 'high' },
        slots: [],
        pinnedFacts: ['设计定稿已冻结'],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('Teto pre-merge compression and self-memory loop', () => {
  it('prefers fast low-cost models for pre-merge compression even if Teto slot still points to expensive codex', () => {
    const state = createBoardFixture('/tmp/unused')
    const candidates = pickTetoFastCompressModels(state)
    expect(candidates[0]).toEqual({ cli: 'traecli', model: 'glm-5.4' })
  })

  it('short-circuits with 0-Token when source and target share the same session and reason is auto-generated', async () => {
    const tetoHome = await makeTempDir('orca-teto-home-')
    const state = createBoardFixture('/tmp/unused')
    const runLlm = vi.fn(async () => null)

    const res = await compressSubtaskMergeWithTeto(
      undefined,
      {
        requirementId: 'req-evo',
        targetBigTaskId: 'bt-board',
        sourceSeq: 29,
        sourceTitle: '打通会话运行态自动投影',
        sourceNotes: '一大堆历史追加指令...',
        sourceAttachments: [
          { name: 'shot1.png', kind: 'image', path: '/tmp/shot1.png' },
          { name: 'shot2.png', kind: 'image', path: '/tmp/shot2.png' }
        ],
        targetSeq: 41,
        targetTitle: '修复 placetab 状态显示',
        targetNotes: '目标备注',
        userReason: '合并助手推荐：同闭环',
        hasNewUserAttachments: false,
        sharesSession: true
      },
      {
        getState: async () => state,
        tetoHomeDir: tetoHome,
        runLlm
      }
    )

    expect(runLlm).not.toHaveBeenCalled()
    expect(res.mode).toBe('same_session_skip')
    expect(res.shouldNotifyTargetSession).toBe(false)
    const logText = await readFile(join(tetoHome, 'memory', 'merge-log.md'), 'utf8')
    expect(logText).toContain('#29→#41')
    expect(logText).toContain('同会话免唤醒(0-Token)')
    expect(logText).toContain('已拦截 2 个旧附件免重传')
  })

  it('skips waking target session when cross-session merge has no pending work, and persists Teto memory', async () => {
    const tetoHome = await makeTempDir('orca-teto-home-')
    const state = createBoardFixture('/tmp/unused')

    const res = await compressSubtaskMergeWithTeto(
      undefined,
      {
        requirementId: 'req-evo',
        targetBigTaskId: 'bt-board',
        sourceSeq: 29,
        sourceTitle: '状态投影修复',
        sourceNotes: '[追加指令] 修复未启动误判完成\n[追加指令] 修复排队叠层',
        sourceLastReply: '以上 2 项均已修复并通过测试打包。',
        sourceAttachments: [{ name: 'old.png', kind: 'image', path: '/tmp/old.png' }],
        targetSeq: 41,
        targetTitle: 'placetab 状态收口',
        targetNotes: '已验证',
        userReason: '合并助手推荐：同闭环',
        hasNewUserAttachments: false,
        sharesSession: false
      },
      {
        getState: async () => state,
        tetoHomeDir: tetoHome,
        runLlm: async () =>
          JSON.stringify({
            summary: '#29 的状态投影与叠层排队修复均已合入并打包，无遗留待办。',
            completedItems: ['未启动不误判完成', '排队叠层与加急新开对话已合入'],
            pendingItems: [],
            needsAction: false
          })
      }
    )

    expect(res.mode).toBe('no_pending_skip')
    expect(res.shouldNotifyTargetSession).toBe(false)
    const hints = await readTetoMemoryHints({ homeDir: tetoHome })
    expect(hints.some((line) => line.includes('[合并压缩]') && line.includes('#29→#41'))).toBe(true)
  })

  it('compresses cross-session pending work with old attachments indexed as paths only, and reads back Teto MEMORY.md', async () => {
    const tetoHome = await makeTempDir('orca-teto-home-')
    const state = createBoardFixture('/tmp/unused')

    // First run populates Teto MEMORY.md via distill
    const memRoot = await makeTempDir('orca-teto-l2-')
    let mutableState = createBoardFixture(memRoot)
    await runTetoMemoryDistill(
      undefined,
      {
        kind: 'complete_subtask',
        requirementId: 'req-evo',
        targetBigTaskId: 'bt-board',
        sourceTitle: '合并压缩改造',
        sourceSeq: 33,
        sourceNotes: '已确定旧截图只留路径索引'
      },
      {
        getState: async () => mutableState,
        mutate: async (u) => {
          mutableState = u(mutableState)
          return mutableState
        },
        tetoHomeDir: tetoHome,
        readLastReply: async () => '合并一律前置压缩，旧截图不重传像素。',
        inspectWorktree: async () => ({ diffStat: '' }),
        runLlm: async () =>
          JSON.stringify({
            pinnedFacts: ['合并前置低价模型压缩，旧截图不重传像素'],
            l2Bullets: ['[decision] 合并前置低价模型压缩，旧截图只保留路径索引'],
            summary: '确立 Teto 合并前置压缩规范'
          })
      }
    )

    let capturedPrompt = ''
    const res = await compressSubtaskMergeWithTeto(
      undefined,
      {
        requirementId: 'req-evo',
        targetBigTaskId: 'bt-board',
        sourceSeq: 30,
        sourceTitle: '浮窗布局与拖拽优化',
        sourceNotes: '原始超长历史记录...'.repeat(20),
        sourceAttachments: [{ name: 'ui-before.png', kind: 'image', path: '/tmp/ui-before.png' }],
        targetSeq: 40,
        targetTitle: 'orca的bug',
        targetNotes: '看板放大后按钮点不动',
        userReason: '请把列宽拖拽和放大按钮失效一起修了',
        hasNewUserAttachments: false,
        sharesSession: false
      },
      {
        getState: async () => state,
        tetoHomeDir: tetoHome,
        runLlm: async (prompt) => {
          capturedPrompt = prompt
          return JSON.stringify({
            summary: '需在 #40 中一并处理列宽拖拽与放大后底部滚动。',
            completedItems: ['浮窗 8 槽位已修复'],
            pendingItems: ['补齐列宽可拖拽调整', '验证放大态按钮可点击'],
            needsAction: true
          })
        }
      }
    )

    expect(capturedPrompt).toContain('Teto 历史沉淀记忆')
    expect(capturedPrompt).toContain('确立 Teto 合并前置压缩规范')
    expect(res.mode).toBe('llm_compressed')
    expect(res.shouldNotifyTargetSession).toBe(true)
    expect(res.compactPrompt).toContain('[Teto 合并压缩摘要]')
    expect(res.compactPrompt).toContain('补齐列宽可拖拽调整')
    expect(res.compactPrompt).toContain('ui-before.png (/tmp/ui-before.png)')
    expect(res.compactPrompt).not.toContain('原始超长历史记录...')
  })

  it('deduplicates same-topic auto facts in MEMORY.md while preserving owner-written lines', () => {
    const initial = [
      '# Memory',
      '',
      '- 2026-12-10 主人手写铁律：绝不丢弃验收日志',
      '- 2026-12-12 [合流定论] 「Orca-自进化/编排看板」旧结论',
      ''
    ].join('\n')
    const updated = upsertTetoMemoryText(initial, {
      kind: 'distill',
      topic: 'Orca-自进化/编排看板',
      summary: '新结论已覆盖旧口径',
      at: Date.parse('2026-12-15T10:00:00Z')
    })
    expect(updated).toContain('主人手写铁律：绝不丢弃验收日志')
    expect(updated).toContain('新结论已覆盖旧口径')
    expect(updated).not.toContain('旧结论')
  })
})
