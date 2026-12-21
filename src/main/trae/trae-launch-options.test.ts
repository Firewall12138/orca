import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTraeAcpLaunchArgs, TRAE_LAUNCH_SPEC } from './trae-acp-launch-spec'
import { prepareTraeSessionLaunch } from './trae-launch-options'

const { listing, resume } = vi.hoisted(() => ({ listing: vi.fn(), resume: vi.fn() }))
vi.mock('../native-chat/agent-model-catalog/agent-model-catalog-probe-runner', () => ({
  runAgentModelCatalogListing: listing
}))
vi.mock('./trae-harness-resume', () => ({ prepareTraeHarnessResume: resume }))

function model(variants?: { standard_key?: string | null; max_key?: string | null }) {
  return {
    slug: 'llmbox/gemini-4-neon',
    config_name: 'llmbox/gemini-4-neon',
    model_provider_id: 'custom.llmbox-gemini-4-neon',
    harness_mode: 'codex',
    harness_metadata: { family: 'codex', variant: 'responses' },
    base_instructions: 'Test instructions',
    tool_mode: 'default',
    supported_reasoning_levels: [{ effort: 'high' }],
    ...(variants ? { business_metadata: { variants } } : {})
  }
}

function launch(selection = 'llmbox/gemini-4-neon') {
  const options = { model: selection, contextSize: 'max', effort: 'high' }
  const input: Parameters<typeof prepareTraeSessionLaunch>[0] = {
    launch: {
      command: '/test/traecli',
      prefixArgs: [],
      args: buildTraeAcpLaunchArgs(options),
      spec: TRAE_LAUNCH_SPEC,
      cwd: '/test/bot',
      env: {},
      envToDelete: [],
      fullAccess: false,
      resume: null,
      intendedOptions: options
    },
    dataDirectory: '/test/orca',
    assertCurrent: () => {}
  }
  return input
}

beforeEach(() => vi.clearAllMocks())

describe('Max launch compatibility', () => {
  it.each(['llmbox/gemini-4-neon', 'llmbox/gemini-4-neon__max/high'])(
    'starts an old Max selection on the default variant when Max is explicitly unsupported: %s',
    async (selection) => {
      listing.mockResolvedValue(
        JSON.stringify({ models: [model({ standard_key: null, max_key: null })] })
      )
      const prepared = await prepareTraeSessionLaunch(launch(selection))
      expect(prepared?.args).toContain('model_backend_variant="standard"')
      expect(prepared?.args).not.toContain('model_backend_variant="max"')
      expect(prepared?.args).toContain('model="llmbox/gemini-4-neon"')
      expect(prepared?.args).toContain('model_provider="custom.llmbox-gemini-4-neon"')
      expect(prepared?.args).toContain('model_reasoning_effort="high"')
    }
  )

  it('keeps a supported Max backend selector', async () => {
    listing.mockResolvedValue(
      JSON.stringify({ models: [model({ standard_key: 'neon-standard', max_key: 'neon-max' })] })
    )
    const prepared = await prepareTraeSessionLaunch(launch())
    expect(prepared?.args).toContain('model_backend_variant="neon-max"')
    expect(prepared?.args).toContain('model="neon-max"')
  })

  it.each(['llmbox/gemini-4-neon', 'llmbox/gemini-4-neon__max/high'])(
    'clears a stale Max launch argument even after the saved context preset is removed: %s',
    async (selection) => {
      listing.mockResolvedValue(
        JSON.stringify({ models: [model({ standard_key: null, max_key: null })] })
      )
      const input = launch(selection)
      input.launch.intendedOptions = { model: selection, effort: 'high' }
      const prepared = await prepareTraeSessionLaunch(input)
      expect(prepared?.args).toContain('model_backend_variant="standard"')
      expect(prepared?.args).not.toContain('model_backend_variant="max"')
      expect(prepared?.args).toContain('model="llmbox/gemini-4-neon"')
    }
  )

  it('keeps a supported composite Max selector without an explicit context preset', async () => {
    listing.mockResolvedValue(
      JSON.stringify({ models: [model({ standard_key: 'neon-standard', max_key: 'neon-max' })] })
    )
    const input = launch('llmbox/gemini-4-neon__max/high')
    input.launch.intendedOptions = { model: 'llmbox/gemini-4-neon__max/high', effort: 'high' }
    const prepared = await prepareTraeSessionLaunch(input)
    expect(prepared?.args).toContain('model_backend_variant="neon-max"')
    expect(prepared?.args).toContain('model="neon-max"')
  })

  it.each([undefined, { standard_key: 'neon-standard' }])(
    'does not treat missing Max metadata as an unsupported model: %j',
    async (variants) => {
      listing.mockResolvedValue(JSON.stringify({ models: [model(variants)] }))
      await expect(prepareTraeSessionLaunch(launch())).rejects.toThrow(
        'TRAE did not report a Max context selector'
      )
    }
  )

  it('resumes an old Max chat with the corrected model selector', async () => {
    listing.mockResolvedValue(
      JSON.stringify({ models: [model({ standard_key: null, max_key: null })] })
    )
    resume.mockResolvedValue({ sessionId: 'resumed-1' })
    const input = launch('llmbox/gemini-4-neon__max/high')
    input.launch.resume = {
      sessionId: 'old-1',
      key: 'old-key',
      lossKeys: [],
      mayBeUnsaved: async () => false
    }
    await prepareTraeSessionLaunch(input)
    expect(resume).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'llmbox/gemini-4-neon' }),
      expect.any(Array)
    )
  })
})
