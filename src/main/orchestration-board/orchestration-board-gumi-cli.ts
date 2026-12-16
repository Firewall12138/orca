import { runProcess } from '@orca/process-host'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

function resolveCliCandidates(name: 'traecli' | 'codex'): string[] {
  const ext = process.platform === 'win32' ? '.exe' : ''
  return [name, join(homedir(), '.local', 'bin', `${name}${ext}`)]
}

export async function invokeGumiJsonCli(input: {
  cli: 'traecli' | 'codex'
  model: string
  schema: Record<string, unknown>
  prompt: string
  timeoutMs: number
}): Promise<{ ok: boolean; raw: string }> {
  const tempDir = await mkdtemp(join(tmpdir(), 'orca-gumi-assemble-'))
  const schemaPath = join(tempDir, 'schema.json')
  const outputPath = join(tempDir, 'out.json')
  try {
    await writeFile(schemaPath, JSON.stringify(input.schema), 'utf8')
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
