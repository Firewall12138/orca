import { describe, expect, it } from 'vitest'
import { NATIVE_CHAT_AGENTS } from '../agent-launch/permissions/agent-chat-permission-support'
import {
  buildUniversalDefaultAgentCatalog,
  mergeUniversalAgentCatalog,
  normalizeAgentVisibilityPreferences,
  resolveVisibleAgentCatalog
} from './orchestration-agent-catalog'

describe('orchestration-agent-catalog', () => {
  it('includes every Orca native-chat agent in the default universal catalog', () => {
    const catalog = buildUniversalDefaultAgentCatalog()
    expect(catalog.map((item) => item.id)).toEqual([...NATIVE_CHAT_AGENTS])
    const ids = new Set(catalog.map((item) => item.id))
    expect(ids.has('trae')).toBe(true)
    expect(ids.has('codex')).toBe(true)
    expect(ids.has('claude')).toBe(true)
    expect(ids.has('cursor')).toBe(true)
    expect(ids.has('gemini')).toBe(true)
    expect(ids.has('opencode')).toBe(true)
    expect(ids.has('copilot')).toBe(true)
    expect(ids.has('kimi')).toBe(true)
    expect(ids.has('qwen-code')).toBe(true)
  })

  it('upgrades legacy 4-agent persisted catalogs and applies installed + live model updates', () => {
    const merged = mergeUniversalAgentCatalog({
      persisted: [
        {
          id: 'trae',
          label: 'TRAE',
          available: true,
          models: [
            {
              id: 'gpt-6.2-sol',
              label: 'GPT-6.2-Sol',
              efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
              defaultEffort: 'max'
            }
          ]
        }
      ],
      installedAgents: new Set(['codex', 'gemini', 'opencode']),
      liveModelsByAgent: new Map([
        [
          'gemini',
          [
            {
              id: 'gemini-2.5-pro',
              label: 'Gemini 2.5 Pro',
              efforts: ['low', 'high'],
              defaultEffort: 'high'
            }
          ]
        ]
      ])
    })
    expect(merged).toHaveLength(NATIVE_CHAT_AGENTS.length)
    const trae = merged.find((item) => item.id === 'trae')!
    // Stale 5-effort persisted TRAE list is replaced by corrected defaults when no live TRAE listing is present.
    expect(trae.models.find((m) => m.id === 'gpt-6.2-sol')?.efforts).toEqual([
      'low',
      'medium',
      'high',
      'xhigh'
    ])
    expect(trae.available).toBe(false)
    const gemini = merged.find((item) => item.id === 'gemini')!
    expect(gemini.available).toBe(true)
    expect(gemini.models[0]?.id).toBe('gemini-2.5-pro')
  })

  it('sorts favorites first, then installed, filters hidden and onlyShowFavorites, and keeps pinned agent', () => {
    const catalog = mergeUniversalAgentCatalog({
      installedAgents: new Set(['codex', 'cursor', 'gemini'])
    })
    const prefs = normalizeAgentVisibilityPreferences({
      favorites: ['gemini', 'trae'],
      hidden: ['trae', 'claude', 'opencode'],
      onlyShowFavorites: false
    })
    // Starring takes precedence over hidden.
    expect(prefs.hidden).not.toContain('trae')
    expect(prefs.favorites).toEqual(['gemini', 'trae'])

    const { items, hiddenCount } = resolveVisibleAgentCatalog(catalog, prefs)
    expect(items[0]?.id).toBe('gemini')
    expect(items[1]?.id).toBe('trae')
    // Installed non-favorites come next.
    expect(items.slice(2, 4).map((i) => i.id)).toEqual(['codex', 'cursor'])
    expect(items.some((i) => i.id === 'claude')).toBe(false)
    expect(hiddenCount).toBe(2)

    // Pinning a hidden agent preserves it in the visible list.
    const pinned = resolveVisibleAgentCatalog(catalog, prefs, 'claude')
    expect(pinned.items.some((i) => i.id === 'claude')).toBe(true)

    // onlyShowFavorites restricts list to starred favorites (plus pinned if any).
    const favOnly = resolveVisibleAgentCatalog(
      catalog,
      { ...prefs, onlyShowFavorites: true },
      'codex'
    )
    expect(favOnly.items.map((i) => i.id)).toEqual(['gemini', 'trae', 'codex'])
    expect(favOnly.hiddenCount).toBe(catalog.length - 3)

    // Expanding shows every agent.
    const expanded = resolveVisibleAgentCatalog(
      catalog,
      { ...prefs, onlyShowFavorites: true },
      undefined,
      true
    )
    expect(expanded.items).toHaveLength(catalog.length)
    expect(expanded.hiddenCount).toBe(0)
  })
})
