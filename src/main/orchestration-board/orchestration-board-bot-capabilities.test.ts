import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  DEFAULT_ORCHESTRATION_BOT_CONFIG,
  enabledVocaloidPresetNameSet,
  isBotHiddenByBoardConfig,
  normalizeOrchestrationBotConfig,
  resolveDirectDispatchButtonPresentation
} from '../../shared/orchestration-board/orchestration-bot-config'
import { withoutBoardHiddenBots } from '../../renderer/src/components/orchestration-board/board-hidden-bots'
import {
  applyCapabilityBlocksToSoul,
  detectInjectedCapabilities
} from './orchestration-board-bot-capabilities'
import { resolveBoundRoleBot } from './orchestration-board-bot-resolver'

function makeBot(id: string, name: string, paused = false): Bot {
  return {
    id,
    name,
    agent: 'trae',
    folder: name.toLowerCase(),
    folderWorkspaceId: `fw-${id}`,
    paused
  } as unknown as Bot
}

describe('orchestration-board bot decoupling & SOUL capability injection', () => {
  it('non-destructively appends, updates, and removes modular capability blocks in SOUL.md', () => {
    const userSoul = '# My Work Bot\n\nFocus on backend Go services and concise PR reviews.\n'
    const withTwo = applyCapabilityBlocksToSoul(userSoul, ['dispatcher', 'memory'])
    expect(withTwo).toContain('# My Work Bot')
    expect(withTwo).toContain('Focus on backend Go services and concise PR reviews.')
    expect(detectInjectedCapabilities(withTwo)).toEqual(['dispatcher', 'memory'])

    // Re-applying same capabilities is idempotent.
    expect(applyCapabilityBlocksToSoul(withTwo, ['dispatcher', 'memory'])).toBe(withTwo)

    // Switching to intake-only removes dispatcher/memory cleanly without altering user text.
    const withIntakeOnly = applyCapabilityBlocksToSoul(withTwo, ['intake'])
    expect(detectInjectedCapabilities(withIntakeOnly)).toEqual(['intake'])
    expect(withIntakeOnly).toContain('Focus on backend Go services and concise PR reviews.')

    // Removing all capabilities restores user SOUL cleanly.
    const cleaned = applyCapabilityBlocksToSoul(withIntakeOnly, [])
    expect(detectInjectedCapabilities(cleaned)).toEqual([])
    expect(cleaned).toBe(userSoul)
  })

  it('defaults vocaloid preset to disabled and resolves decoupled role bindings accurately', () => {
    expect(DEFAULT_ORCHESTRATION_BOT_CONFIG.vocaloidPresetEnabled).toBe(false)
    const bots = [
      makeBot('b-miku', 'Miku'),
      makeBot('b-gumi', 'GUMI'),
      makeBot('b-teto', 'Teto'),
      makeBot('b-custom', 'MyAssistant')
    ]
    const runtime = { bots: { list: () => bots } } as never

    // Preset disabled + no binding => fully decoupled (null)
    expect(
      resolveBoundRoleBot(runtime, { botConfig: DEFAULT_ORCHESTRATION_BOT_CONFIG }, 'dispatcher')
    ).toBeNull()

    // Explicit user binding works even while Vocaloid preset is disabled and hidden
    const customConfig = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: false,
      hideVocaloidPresetBots: true,
      roleBindings: {
        dispatcherBotId: 'b-custom',
        intakeBotId: 'b-custom',
        memoryBotId: null
      }
    })
    expect(resolveBoundRoleBot(runtime, { botConfig: customConfig }, 'dispatcher')?.id).toBe(
      'b-custom'
    )
    expect(resolveBoundRoleBot(runtime, { botConfig: customConfig }, 'intake')?.id).toBe('b-custom')
    expect(resolveBoundRoleBot(runtime, { botConfig: customConfig }, 'memory')).toBeNull()

    // Preset enabled & visible falls back to Miku / GUMI / Teto when roleBindings are null
    const presetOn = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: false
    })
    expect(resolveBoundRoleBot(runtime, { botConfig: presetOn }, 'dispatcher')?.name).toBe('Miku')
    expect(resolveBoundRoleBot(runtime, { botConfig: presetOn }, 'intake')?.name).toBe('GUMI')
    expect(resolveBoundRoleBot(runtime, { botConfig: presetOn }, 'memory')?.name).toBe('Teto')

    // One-click hide stops fallback to Vocaloid preset bots
    const presetHidden = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: true
    })
    expect(resolveBoundRoleBot(runtime, { botConfig: presetHidden }, 'dispatcher')).toBeNull()
  })

  it('hides only built-in Vocaloid presets in sidebar and renders accurate compact button labels', () => {
    const bots = [
      { id: '1', name: 'Miku' },
      { id: '2', name: 'Teto' },
      { id: '3', name: 'GUMI' },
      { id: '4', name: 'Yuki' },
      { id: '5', name: 'V flower' },
      { id: '6', name: 'MyAssistant' }
    ]
    const hiddenConfig = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: true,
      enabledExpansionBotIds: ['bot-yuki']
    })
    const filtered = withoutBoardHiddenBots(bots, {
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: true,
      enabledExpansionBotIds: new Set(['bot-yuki']),
      hiddenBotIds: new Set(),
      config: hiddenConfig
    })
    expect(filtered.map((b) => b.name)).toEqual(['MyAssistant'])

    // 3 core bots enabled by default; 5 expansion bots are individually opt-in (desktop & mobile).
    const coreOnlyConfig = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: false,
      enabledExpansionBotIds: []
    })
    expect(
      bots.filter((b) => !isBotHiddenByBoardConfig(b, coreOnlyConfig)).map((b) => b.name)
    ).toEqual(['Miku', 'Teto', 'GUMI', 'MyAssistant'])
    expect([...enabledVocaloidPresetNameSet(coreOnlyConfig)]).toEqual(['miku', 'teto', 'gumi'])

    // Enabling a subset of expansion bots reveals only the selected ones alongside the 3 core bots.
    const partialExpansionConfig = normalizeOrchestrationBotConfig({
      vocaloidPresetEnabled: true,
      hideVocaloidPresetBots: false,
      enabledExpansionBotIds: ['bot-vflower']
    })
    expect(
      bots.filter((b) => !isBotHiddenByBoardConfig(b, partialExpansionConfig)).map((b) => b.name)
    ).toEqual(['Miku', 'Teto', 'GUMI', 'V flower', 'MyAssistant'])
    expect([...enabledVocaloidPresetNameSet(partialExpansionConfig)]).toEqual([
      'miku',
      'teto',
      'gumi',
      'v flower'
    ])

    expect(resolveDirectDispatchButtonPresentation(DEFAULT_ORCHESTRATION_BOT_CONFIG).label).toBe(
      '直交派单'
    )
    expect(
      resolveDirectDispatchButtonPresentation({
        vocaloidPresetEnabled: true,
        hideVocaloidPresetBots: false
      }).label
    ).toBe('直交 Miku')
    expect(
      resolveDirectDispatchButtonPresentation({
        directDispatch: {
          mode: 'bot_chat',
          targetBotId: 'b-custom',
          targetBotName: 'MyAssistant',
          openNewChat: true,
          focusNewChat: false
        }
      }).label
    ).toBe('直交 MyAssist...')
  })
})
