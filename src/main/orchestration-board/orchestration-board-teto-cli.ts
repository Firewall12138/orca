import { runProcess } from '@orca/process-host'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { TETO_DISTILL_SCHEMA } from './orchestration-board-teto-memory'

export type TetoCliCandidate = { cli: 'traecli' | 'codex'; model: string }

function resolveCliCandidates(name: 'traecli' | 'codex'): string[] {
  const ext = process.platform === 'win32' ? '.exe' : ''
  return [name, join(homedir(), '.local', 'bin', `${name}${ext}`)]
}

export function pickTetoModelCandidates(state: OrchestrationBoardState): TetoCliCandidate[] {
  const out: TetoCliCandidate[] = []
  const push = (cli: 'traecli' | 'codex', model: string | undefined) => {
    const trimmed = model?.trim()
    if (!trimmed || out.some((item) => item.cli === cli && item.model === trimmed)) {
      return
    }
    out.push({ cli, model: trimmed })
  }
  const teto = state.vocaloidRoster.find(
    (bot) => bot.role === 'memory' || bot.name.trim().toLowerCase() === 'teto'
  )
  if (teto?.defaultEngine.agent === 'codex') {
    push('codex', teto.defaultEngine.model)
  } else if (teto?.defaultEngine.agent === 'trae') {
    push('traecli', teto.defaultEngine.model)
  }
  const codexCat = state.agentCatalog.find((a) => a.id === 'codex' && a.available)
  const preferredCodex =
    codexCat?.models.find((m) => /gemini-4-neon|gpt-6\.2/i.test(m.id)) ?? codexCat?.models[0]
  push('codex', preferredCodex?.id)
  const traeCat = state.agentCatalog.find((a) => a.id === 'trae' && a.available)
  const preferredTrae =
    traeCat?.models.find((m) => /glm-5\.4|gpt-6\.2/i.test(m.id)) ?? traeCat?.models[0]
  push('traecli', preferredTrae?.id)
  return out.slice(0, 2)
}

/**
 * Picks fast/low-cost models first for pre-merge context compression so merging never wakes
 * expensive coding models just to summarize old instructions.
 */
export function pickTetoFastCompressModels(state: OrchestrationBoardState): TetoCliCandidate[] {
  const out: TetoCliCandidate[] = []
  const push = (cli: 'traecli' | 'codex', model: string | undefined) => {
    const trimmed = model?.trim()
    if (!trimmed || out.some((item) => item.cli === cli && item.model === trimmed)) {
      return
    }
    out.push({ cli, model: trimmed })
  }
  const isFastModel = (model: string | undefined) =>
    Boolean(model && /glm-5\.4|deepseek-v4\.1-flash|flash|turbo|ultrafast/i.test(model))

  const teto = state.vocaloidRoster.find(
    (bot) => bot.role === 'memory' || bot.name.trim().toLowerCase() === 'teto'
  )
  if (teto?.defaultEngine.agent === 'trae' && isFastModel(teto.defaultEngine.model)) {
    push('traecli', teto.defaultEngine.model)
  }
  const gumi = state.vocaloidRoster.find((bot) => bot.role === 'intake')
  if (gumi?.defaultEngine.agent === 'trae' && isFastModel(gumi.defaultEngine.model)) {
    push('traecli', gumi.defaultEngine.model)
  }
  const traeCat = state.agentCatalog.find((a) => a.id === 'trae' && a.available)
  if (traeCat) {
    const preferredFast =
      traeCat.models.find((m) => /glm-5\.4/i.test(m.id)) ??
      traeCat.models.find((m) => /deepseek-v4\.1-flash/i.test(m.id)) ??
      traeCat.models[0]
    push('traecli', preferredFast?.id)
  }
  for (const fallback of pickTetoModelCandidates(state)) {
    push(fallback.cli, fallback.model)
  }
  return out.slice(0, 2)
}

export async function invokeTetoCli(input: {
  cli: 'traecli' | 'codex'
  model: string
  prompt: string
  schema?: Record<string, unknown>
  timeoutMs: number
}): Promise<{ ok: boolean; raw: string }> {
  const tempDir = await mkdtemp(join(tmpdir(), 'orca-teto-distill-'))
  const schemaPath = join(tempDir, 'schema.json')
  const outputPath = join(tempDir, 'out.json')
  try {
    await writeFile(schemaPath, JSON.stringify(input.schema ?? TETO_DISTILL_SCHEMA), 'utf8')
    const args = [
      'exec',
      '-C',
      tempDir,
      '--ephemeral',
      '--skip-git-repo-check',
      ...(input.cli === 'traecli' ? ['--ignore-user-config', '--ignore-rules'] : []),
      '-s',
      'read-only',
      '-c',
      'model_reasoning_effort=low',
      '-m',
      input.model,
      '--output-schema',
      schemaPath,
      '-o',
      outputPath,
      input.prompt
    ]
    for (const bin of resolveCliCandidates(input.cli)) {
      try {
        const res = await runProcess({
          program: bin,
          args,
          cwd: tempDir,
          timeoutMs: input.timeoutMs
        })
        if (res.code !== 0) {
          continue
        }
        const raw = await readFile(outputPath, 'utf8').catch(() => res.stdout)
        return { ok: true, raw }
      } catch {
        // Try next binary candidate.
      }
    }
    return { ok: false, raw: '' }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
