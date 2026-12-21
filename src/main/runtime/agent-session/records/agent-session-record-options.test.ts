import { describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  pickAgentSessionOption,
  recordAgentSessionRanOptions
} from './agent-session-record-options'

const MODELS: AgentSessionModelOption[] = [
  {
    id: 'gpt-6.1-sol',
    label: 'GPT-6.1-Sol',
    isDefault: false,
    efforts: [],
    contextSizes: [
      { value: 'standard', label: '475K' },
      { value: 'max', label: '800K' }
    ],
    defaultContextSize: 'standard'
  },
  {
    id: 'llmbox/gemini-4-neon',
    label: 'Neon',
    isDefault: false,
    efforts: [],
    contextSizes: []
  }
]

function record(options: Record<string, string>): AgentSessionRecord {
  return {
    schemaVersion: 2,
    sessionId: 'chat-1',
    provider: 'trae',
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'folder:bot',
      workspaceKind: 'folder'
    },
    accountHome: { variable: 'TRAECLI_HOME', path: '/test/trae' },
    providerHandleChain: [],
    options,
    createdAt: 1,
    updatedAt: 1,
    lease: {
      sessionId: 'chat-1',
      runtimeKind: 'native',
      runtimeFence: 1,
      handoffStage: null,
      provenHandleLinkId: null,
      ownerProcess: null,
      reservedSpawnToken: null,
      leaseDeadlineAt: 0,
      lastRenewedAt: 1,
      handoffOperationId: null,
      claimKeyId: 'key-1',
      claimStatus: 'released',
      unreconciled: false,
      deathEvidence: null
    }
  }
}

describe('model context option persistence', () => {
  it('clears Max when switching to a model with no context presets and retains other picks', () => {
    const next = pickAgentSessionOption(
      record({ model: 'gpt-6.1-sol', contextSize: 'max', effort: 'xhigh' }),
      {
        sessionId: 'chat-1',
        fence: 1,
        key: 'model',
        value: 'llmbox/gemini-4-neon',
        models: MODELS,
        now: 2
      }
    )
    expect(next.options).toEqual({ model: 'llmbox/gemini-4-neon', effort: 'xhigh' })
  })

  it('keeps Max when the target supports it', () => {
    const next = pickAgentSessionOption(record({ model: 'other', contextSize: 'max' }), {
      sessionId: 'chat-1',
      fence: 1,
      key: 'model',
      value: 'gpt-6.1-sol',
      models: MODELS,
      now: 2
    })
    expect(next.options).toEqual({ model: 'gpt-6.1-sol', contextSize: 'max' })
  })

  it.each([
    { models: undefined },
    { models: [] },
    { models: [{ id: 'unknown', label: 'Unknown', efforts: [], isDefault: false }] }
  ])('retains saved context when model capabilities are unknown: %j', ({ models }) => {
    const next = pickAgentSessionOption(record({ model: 'gpt-6.1-sol', contextSize: 'max' }), {
      sessionId: 'chat-1',
      fence: 1,
      key: 'model',
      value: 'unknown',
      models,
      now: 2
    })
    expect(next.options).toEqual({ model: 'unknown', contextSize: 'max' })
  })

  it('clears an old unsupported Max setting after a resumed turn without overwriting effort', () => {
    const next = recordAgentSessionRanOptions(
      record({ model: 'llmbox/gemini-4-neon', contextSize: 'max', effort: 'xhigh' }),
      {
        sessionId: 'chat-1',
        fence: 1,
        model: 'llmbox/gemini-4-neon',
        options: { contextSize: 'max', effort: 'low' },
        models: MODELS,
        now: 2
      }
    )
    expect(next.options).toEqual({ model: 'llmbox/gemini-4-neon', effort: 'xhigh' })
  })

  it('ignores a stale turn after a concurrent model switch', () => {
    const current = record({ model: 'gpt-6.1-sol', contextSize: 'max' })
    expect(
      recordAgentSessionRanOptions(current, {
        sessionId: 'chat-1',
        fence: 1,
        model: 'llmbox/gemini-4-neon',
        options: {},
        models: MODELS,
        now: 2
      })
    ).toBe(current)
  })
})
