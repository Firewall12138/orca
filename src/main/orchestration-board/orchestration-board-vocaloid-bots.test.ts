import { describe, expect, it } from 'vitest'
import { soulSpecialty } from '../../shared/bot-roster'
import { BotAvatarColorSchema } from '../../shared/bots/bot-avatar-color'
import { BotLaunchSchema } from '../../shared/bots/bot-launch'
import { BotCreate } from '../../shared/rpc-contract/bots-lifecycle-params'
import { resolveVocaloidSpecTarget } from './orchestration-board-vocaloid-bots'
import { VOCALOID_BOT_SPECS } from './orchestration-board-vocaloid-souls'

describe('VOCALOID_BOT_SPECS', () => {
  it('defines all 8 Vocaloid bots in exact order with valid Orca schemas and rich SOULs', () => {
    expect(VOCALOID_BOT_SPECS.map((s) => s.name)).toEqual([
      'Miku',
      'Teto',
      'GUMI',
      'Yuki',
      'V flower',
      'Yukari',
      'Rin',
      'IA'
    ])
    for (const spec of VOCALOID_BOT_SPECS) {
      const launch = {
        ...(spec.model ? { model: spec.model } : {}),
        ...(spec.effort ? { options: { effort: spec.effort } } : {})
      }
      expect(BotAvatarColorSchema.safeParse(spec.avatarColor).success).toBe(true)
      expect(BotLaunchSchema.safeParse(launch).success).toBe(true)
      expect(
        BotCreate.safeParse({
          name: spec.name,
          agent: spec.agent,
          avatarColor: spec.avatarColor,
          launch
        }).success
      ).toBe(true)
      const specialty = soulSpecialty(spec.soul)
      expect(specialty).toBeTruthy()
      expect(specialty!.length).toBeGreaterThan(20)
    }
  })

  it('falls back cleanly to an installed BotAgent when TRAE/Codex are absent on the host', () => {
    const miku = VOCALOID_BOT_SPECS[0]!
    expect(resolveVocaloidSpecTarget(miku, new Set(['trae', 'codex']))).toEqual({
      agent: 'trae',
      launch: { model: 'gpt-6.2-sol', options: { effort: 'xhigh' } }
    })
    expect(resolveVocaloidSpecTarget(miku, new Set(['gemini', 'opencode']))).toEqual({
      agent: 'opencode',
      launch: undefined
    })
    expect(resolveVocaloidSpecTarget(miku, new Set())).toEqual({
      agent: 'trae',
      launch: { model: 'gpt-6.2-sol', options: { effort: 'xhigh' } }
    })
    expect(
      resolveVocaloidSpecTarget(miku, new Set(['trae', 'codex']), {
        agent: 'trae',
        model: 'glm-5.4',
        effort: 'max',
        contextSize: 'max'
      })
    ).toEqual({
      agent: 'trae',
      launch: { model: 'glm-5.4', options: { effort: 'max', contextSize: 'max' } }
    })
  })
})
