import { describe, expect, it } from 'vitest'
import { AcpStructuredOptions } from '../options/acp-structured-options'
import { TRAE_ACP_DIALECT } from '../acp-dialects/trae-dialect'
import {
  nativeChatSessionChoiceLabel,
  sayNativeChatSessionOptionEnglish
} from '../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { agentPickerEntryOptions } from '../../../shared/agent-launch/picker/agent-launch-picker-catalog'

describe('TRAE model identifiers', () => {
  it('decomposes composite TRAE MAX/effort model IDs and writes model, effort, and contextSize cleanly', () => {
    const options = new AcpStructuredOptions(TRAE_ACP_DIALECT)
    options.adoptSession(
      {
        models: {
          currentModelId: 'gpt-6.1-sol/max/xhigh',
          availableModels: [
            {
              modelId: 'gpt-6.1-sol/high',
              name: 'GPT-6.1-Sol (high)',
              _meta: {
                trae: { contextWindow: 475000, maxContextWindow: 800000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'gpt-6.1-sol/xhigh',
              name: 'GPT-6.1-Sol (xhigh)',
              _meta: {
                trae: { contextWindow: 475000, maxContextWindow: 800000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'gpt-6.1-sol/max/high',
              name: 'GPT-6.1-Sol (high, max)',
              _meta: {
                trae: { contextWindow: 475000, maxContextWindow: 800000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'gpt-6.1-sol/max/xhigh',
              name: 'GPT-6.1-Sol (xhigh, max)',
              _meta: {
                trae: { contextWindow: 475000, maxContextWindow: 800000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'glm-5.4/max',
              name: 'GLM-5.4 (max)',
              _meta: {
                trae: { contextWindow: 200000, maxContextWindow: 1000000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'glm-5.4/max/max',
              name: 'GLM-5.4 (max, max)',
              _meta: {
                trae: { contextWindow: 200000, maxContextWindow: 1000000, supportsMaxMode: true }
              }
            },
            {
              modelId: 'Doubao-Seed-Code',
              name: 'Seed-Code',
              _meta: { trae: { contextWindow: 116000, supportsMaxMode: false } }
            }
          ]
        },
        configOptions: [
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            type: 'select',
            currentValue: 'gpt-6.1-sol',
            options: [{ value: 'gpt-6.1-sol', name: 'GPT-6.1-Sol' }]
          },
          {
            id: 'reasoning_effort',
            name: 'Reasoning',
            category: 'thought_level',
            type: 'select',
            currentValue: 'xhigh',
            options: [{ value: 'xhigh', name: 'Xhigh' }]
          }
        ]
      },
      'loaded'
    )
    const menu = options.read()
    expect(menu.current).toEqual({
      model: 'gpt-6.1-sol',
      effort: 'xhigh',
      contextSize: 'max',
      confirmed: ['model', 'effort', 'contextSize']
    })
    expect(menu.models.map((m) => m.id)).toEqual(['gpt-6.1-sol', 'glm-5.4', 'Doubao-Seed-Code'])
    expect(menu.models[0].efforts.map((e) => e.value)).toEqual(['high', 'xhigh'])
    expect(menu.models[0].contextSizes).toEqual([
      { value: 'standard', label: '475K' },
      { value: 'max', label: '800K', description: 'Max context' }
    ])
    expect(menu.models[1].efforts.map((e) => e.value)).toEqual(['max'])
    expect(menu.models[2].efforts).toEqual([])
    expect(menu.models[2].contextSizes).toEqual([])
    // Preserves direct concrete ID passthrough as well as family+effort+contextSize resolution.
    expect(options.write('model', 'gpt-6.1-sol/max/xhigh')).toEqual({
      method: 'model',
      modelId: 'gpt-6.1-sol/max/xhigh'
    })
    expect(options.write('model', 'gpt-6.1-sol')).toEqual({
      method: 'model',
      modelId: 'gpt-6.1-sol/max/xhigh'
    })
    expect(options.write('effort', 'high')).toEqual({
      method: 'model',
      modelId: 'gpt-6.1-sol/max/high'
    })
    expect(options.write('contextSize', 'standard')).toEqual({
      method: 'model',
      modelId: 'gpt-6.1-sol/xhigh'
    })
    // Clamps xhigh -> max when switching to GLM-5.4 while preserving max context.
    expect(options.write('model', 'glm-5.4')).toEqual({
      method: 'model',
      modelId: 'glm-5.4/max/max'
    })
    // Switches cleanly to no-effort, non-max model.
    expect(options.write('model', 'Doubao-Seed-Code')).toEqual({
      method: 'model',
      modelId: 'Doubao-Seed-Code'
    })
    expect(options.supportsContextSize()).toBe(true)
    expect(
      options.adoptSatisfiedWrite('contextSize', 'max', {
        method: 'model',
        modelId: 'gpt-6.1-sol/max/xhigh'
      })
    ).toBe(true)
    expect(
      nativeChatSessionChoiceLabel(
        { value: 'max', label: '1M', description: 'Max context' },
        sayNativeChatSessionOptionEnglish,
        'contextSize'
      )
    ).toBe('1M')
    expect(
      nativeChatSessionChoiceLabel(
        { value: 'max', label: 'Max' },
        sayNativeChatSessionOptionEnglish,
        'effort'
      )
    ).toBe('Max')

    // Picker preserves per-model discovered contextSizes and hides contextSize when empty.
    const gptOpts = agentPickerEntryOptions(
      {
        agent: 'trae',
        terminal: {},
        catalog: { origin: 'live-session', fetchedAt: 1, models: menu.models }
      },
      'gpt-6.1-sol',
      'chat'
    )
    expect(gptOpts.find((o) => o.id === 'contextSize')?.kind).toEqual({
      type: 'select',
      choices: [
        { value: 'standard', label: '475K' },
        { value: 'max', label: '800K', description: 'Max context' }
      ],
      defaultValue: 'standard',
      defaultIsCliDefault: true
    })
    const doubaoOpts = agentPickerEntryOptions(
      {
        agent: 'trae',
        terminal: {},
        catalog: { origin: 'live-session', fetchedAt: 1, models: menu.models }
      },
      'Doubao-Seed-Code',
      'chat'
    )
    expect(doubaoOpts.some((o) => o.id === 'contextSize')).toBe(false)
    expect(doubaoOpts.some((o) => o.id === 'effort')).toBe(false)
  })
})
