import { describe, expect, it } from 'vitest'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_ENGINE
} from './orchestration-board-defaults'
import { resolveMikuDispatchTarget, suggestRequirementForText } from './orchestration-miku-router'
import type { OrchestrationBoardState } from './orchestration-board-types'

function multiWorkspaceBoard(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    activeRequirementId: 'req-orca',
    requirements: [
      {
        id: 'req-orca',
        name: 'Orca-自进化',
        worktreeId: 'wt-orca',
        worktreePath: '/Users/dev/orca/projects/FeishuSddBridge',
        repoName: 'Orca-自进化',
        branch: 'Orca-自进化',
        assignedBotId: 'bot-vflower',
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      },
      {
        id: 'req-multi-loc',
        name: 'feature-ttls-poi-multi-location',
        worktreeId: 'wt-multi',
        worktreePath: '/Users/dev/local_review_sdd',
        repoName: 'local_review_sdd',
        branch: 'feature-ttls-poi-multi-location',
        assignedBotId: null,
        constraints: [],
        autoNamingPending: false,
        lastActiveAt: 1000,
        createdAt: 1000
      },
      {
        id: 'req-place-tab',
        name: 'place-tab',
        worktreeId: 'wt-place-tab',
        worktreePath: '/Users/dev/local_review_sdd-workspaces/place-tab',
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
        id: 'bt-orca-1',
        requirementId: 'req-orca',
        title: '编排看板与桌面浮窗自进化',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'bt-place-1',
        requirementId: 'req-place-tab',
        title: '主链路开发',
        topology: 'dag',
        defaultEngine: DEFAULT_ENGINE,
        slots: [],
        pinnedFacts: [],
        order: 0,
        createdAt: 1000,
        updatedAt: 1000
      },
      {
        id: 'bt-place-2',
        requirementId: 'req-place-tab',
        title: '离线数据查验',
        topology: 'iterative_pool',
        defaultEngine: DEFAULT_ENGINE,
        slots: [],
        pinnedFacts: ['Hive 分区核对'],
        order: 1,
        createdAt: 1000,
        updatedAt: 1000
      }
    ]
  }
}

describe('orchestration miku router', () => {
  it('routes hyphen-stripped names like placetab测试任务 to place-tab instead of activeRequirement', () => {
    const board = multiWorkspaceBoard()
    const suggestion = suggestRequirementForText(
      { title: 'placetab测试任务', body: 'placetab测试任务' },
      board.requirements
    )
    expect(suggestion?.requirementId).toBe('req-place-tab')
    expect(suggestion?.requirementName).toBe('place-tab')

    const resolved = resolveMikuDispatchTarget(board, { body: 'placetab测试任务' })
    expect(resolved?.requirement.id).toBe('req-place-tab')
    expect(resolved?.bigTask?.id).toBe('bt-place-1')
  })

  it('prefers matching BigTask within the matched requirement when context names it', () => {
    const board = multiWorkspaceBoard()
    const resolved = resolveMikuDispatchTarget(board, {
      body: 'place-tab 的 Hive 分区离线数据查验需要补跑'
    })
    expect(resolved?.requirement.id).toBe('req-place-tab')
    expect(resolved?.bigTask?.id).toBe('bt-place-2')
  })

  it('returns null instead of dumping unmatched tasks into activeRequirement', () => {
    const board = multiWorkspaceBoard()
    const resolved = resolveMikuDispatchTarget(board, {
      body: '下周三团建餐厅投票统计'
    })
    expect(resolved).toBeNull()
  })
})
