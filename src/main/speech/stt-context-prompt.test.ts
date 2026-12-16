import { describe, expect, it } from 'vitest'
import { buildSttContextPrompt } from './stt-context-prompt'

describe('buildSttContextPrompt', () => {
  it('adds Simplified Chinese + tech term anchor for zh and Chinese-locale auto dictation', () => {
    const zhPrompt = buildSttContextPrompt('zh', ['PlaceTab', 'ByteGraph'])
    expect(zhPrompt).toContain('简体中文')
    expect(zhPrompt).toContain('Orca')
    expect(zhPrompt?.endsWith('ByteGraph, PlaceTab.')).toBe(true)

    const autoZhPrompt = buildSttContextPrompt(undefined, [], 'zh-CN')
    expect(autoZhPrompt).toContain('简体中文')
  })

  it('keeps non-Chinese locales clean with user vocabulary only', () => {
    expect(buildSttContextPrompt('en', [], 'en-US')).toBeUndefined()
    expect(buildSttContextPrompt('en', ['Orca', 'Miku'], 'en-US')).toBe('Miku, Orca.')
    expect(buildSttContextPrompt(undefined, [], 'en-US')).toBeUndefined()
  })
})
