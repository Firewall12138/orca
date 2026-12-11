import { describe, expect, it } from 'vitest'
import { soulSpecialty } from '../../shared/bot-roster'
import { BotAvatarColorSchema } from '../../shared/bots/bot-avatar-color'
import { BotLaunchSchema } from '../../shared/bots/bot-launch'
import { BotCreate } from '../../shared/rpc-contract/bots-lifecycle-params'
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
})
