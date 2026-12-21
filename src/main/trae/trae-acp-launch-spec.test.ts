import { describe, expect, it } from 'vitest'
import { buildTraeAcpLaunchArgs } from './trae-acp-launch-spec'
import { parseTraeModelListing } from './trae-model-catalog'

describe('buildTraeAcpLaunchArgs', () => {
  it('passes bare acp serve when no model options are specified', () => {
    expect(buildTraeAcpLaunchArgs({})).toEqual(['acp', 'serve'])
  })

  it('forwards model, max variant, and reasoning effort via -c flags without touching config files', () => {
    expect(
      buildTraeAcpLaunchArgs({
        model: 'glm-5.4',
        effort: 'max',
        contextSize: 'max'
      })
    ).toEqual([
      '-c',
      'model="glm-5.4"',
      '-c',
      'model_backend_variant="max"',
      '-c',
      'model_reasoning_effort="max"',
      'acp',
      'serve'
    ])
  })

  it('normalizes composite model__max/effort selectors cleanly', () => {
    expect(buildTraeAcpLaunchArgs({ model: 'gpt-6.2-sol__max/xhigh' })).toEqual([
      '-c',
      'model="gpt-6.2-sol"',
      '-c',
      'model_backend_variant="max"',
      '-c',
      'model_reasoning_effort="xhigh"',
      'acp',
      'serve'
    ])
  })

  it('clamps unsupported model/effort pairs at launch time so Trae never rejects the start', () => {
    expect(
      buildTraeAcpLaunchArgs({ model: 'gpt-6.2-sol', effort: 'max', contextSize: 'max' })
    ).toEqual([
      '-c',
      'model="gpt-6.2-sol"',
      '-c',
      'model_backend_variant="max"',
      '-c',
      'model_reasoning_effort="xhigh"',
      'acp',
      'serve'
    ])
    expect(
      buildTraeAcpLaunchArgs({ model: 'glm-5.4', effort: 'xhigh', contextSize: 'max' })
    ).toEqual([
      '-c',
      'model="glm-5.4"',
      '-c',
      'model_backend_variant="max"',
      '-c',
      'model_reasoning_effort="max"',
      'acp',
      'serve'
    ])
    expect(buildTraeAcpLaunchArgs({ model: 'Doubao-Seed-Code', effort: 'high' })).toEqual([
      '-c',
      'model="Doubao-Seed-Code"',
      'acp',
      'serve'
    ])
  })
})

describe('parseTraeModelListing', () => {
  it('distinguishes unsupported Max from missing capability metadata', () => {
    const models = parseTraeModelListing(
      JSON.stringify([
        { name: 'llmbox/gemini-4-neon', _meta: { trae: { supportsMaxMode: false } } },
        { name: 'unknown' }
      ])
    )
    expect(models[0].contextSizes).toEqual([])
    expect(models[1].contextSizes).toBeUndefined()
  })

  it('extracts supportsMaxMode context sizes and reasoning efforts', () => {
    const models = parseTraeModelListing(
      JSON.stringify([
        {
          name: 'GLM-5.4',
          config_name: 'glm-5.4',
          description: 'support reasoning.',
          context_window: 200000,
          _meta: {
            trae: {
              contextWindow: 200000,
              maxContextWindow: 1000000,
              supportsMaxMode: true
            }
          }
        }
      ])
    )
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: 'glm-5.4',
      label: 'GLM-5.4',
      defaultContextSize: 'standard'
    })
    expect(models[0].efforts.map((entry) => entry.value)).toEqual(['low', 'medium', 'high', 'max'])
    expect(models[0].contextSizes).toEqual([
      { value: 'standard', label: '200K' },
      { value: 'max', label: '1M', description: 'Max context' }
    ])
  })
})
