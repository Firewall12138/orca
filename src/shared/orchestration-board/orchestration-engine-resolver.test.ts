import { describe, expect, it } from 'vitest'
import { createInitialOrchestrationBoardState } from './orchestration-board-defaults'
import type { OrchestrationBoardState } from './orchestration-board-types'
import {
  formatAvailableEngineCatalogHint,
  parseExplicitEngineFromText,
  resolveCatalogEngine,
  resolveRequestedEngineForDispatch
} from './orchestration-engine-resolver'

function makeStateWithCatalog(): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    agentPreferences: {
      favorites: ['codex', 'cursor', 'trae'],
      hidden: [],
      onlyShowFavorites: true
    },
    agentCatalog: [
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
          },
          {
            id: 'llmbox/gpt-6.2-sol',
            label: 'llmbox/gpt-6.2-sol',
            efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
            defaultEffort: 'high'
          }
        ]
      },
      {
        id: 'cursor',
        label: 'Cursor',
        available: true,
        models: [
          {
            id: 'claude-opus-5-5',
            label: 'Claude Opus 5.5',
            efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
            defaultEffort: 'medium',
            contextSizes: [
              { value: '300k', label: '300K' },
              { value: '1m', label: '1M' }
            ],
            defaultContextSize: '300k',
            supportsMaxContext: true
          },
          {
            id: 'gpt-6-astra',
            label: 'GPT-6 Astra',
            efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
            defaultEffort: 'medium'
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
            efforts: ['low', 'medium', 'high', 'max'],
            defaultEffort: 'high',
            contextSizes: [
              { value: 'standard', label: '200K' },
              { value: 'max', label: '1M' }
            ],
            defaultContextSize: 'standard',
            supportsMaxContext: true
          }
        ]
      }
    ]
  }
}

describe('orchestration-engine-resolver', () => {
  it('parses exact user phrasing like "使用codex的gemini 4 neon high吧"', () => {
    const state = makeStateWithCatalog()
    const resolved = parseExplicitEngineFromText(
      '这个我觉得需要新开一个大任务，使用codex的gemini 4 neon high吧\n参考文档：https://example.com',
      state
    )
    expect(resolved).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })
  })

  it('respects positive model choice and ignores negated models', () => {
    const state = makeStateWithCatalog()
    expect(
      parseExplicitEngineFromText(
        '选一个Codex加gemini的派过去。不要到GPT6astra,那个模型太贵了。',
        state
      )
    ).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })

    expect(
      parseExplicitEngineFromText('不要用trae，用cursor的claude opus 5.5 max 1m', state)
    ).toEqual({
      agent: 'cursor',
      model: 'claude-opus-5-5',
      effort: 'max',
      contextSize: '1m'
    })
  })

  it('does not falsely match non-directive bug reports or technical cursor nouns', () => {
    const state = makeStateWithCatalog()
    expect(parseExplicitEngineFromText('修复 glm-5.4 展示 bug', state)).toBeNull()
    expect(parseExplicitEngineFromText('分页接口用 cursor 翻页优化一下', state)).toBeNull()
  })

  it('canonicalizes structured LLM hints and lets explicit user directive win over wrong LLM hint', () => {
    const state = makeStateWithCatalog()
    expect(
      resolveCatalogEngine(state, { agent: 'codex', model: 'gemini-4-neon', effort: 'xhigh' })
    ).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'xhigh'
    })
    expect(
      resolveRequestedEngineForDispatch(state, '使用codex的gemini 4 neon high吧', {
        agent: 'trae',
        model: 'glm-5.4',
        effort: 'max'
      })
    ).toEqual({
      agent: 'codex',
      model: 'llmbox/gemini-4-neon',
      effort: 'high'
    })
    expect(formatAvailableEngineCatalogHint(state)).toContain('llmbox/gemini-4-neon')
  })
})
