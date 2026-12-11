import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import type { BotLaunch } from '../../shared/bots/bot-launch'
import type { BotController } from '../bots/bot-controller'
import { VOCALOID_BOT_SPECS, type VocaloidBotSpec } from './orchestration-board-vocaloid-souls'

export type VocaloidProvisionResult = {
  created: string[]
  updated: string[]
  skipped: string[]
  errors: string[]
}

function resolveBotSoulPath(folderName: string): string {
  return join(homedir(), '.orca', 'bots', folderName, 'SOUL.md')
}

function buildSpecLaunch(spec: VocaloidBotSpec): BotLaunch | undefined {
  if (!spec.model && !spec.effort) {
    return undefined
  }
  return {
    ...(spec.model ? { model: spec.model } : {}),
    ...(spec.effort ? { options: { effort: spec.effort } } : {})
  }
}

async function readTextSafe(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return ''
  }
}

export async function provisionVocaloidBots(
  bots: BotController | undefined,
  options: { overwriteSouls?: boolean } = {}
): Promise<VocaloidProvisionResult> {
  const result: VocaloidProvisionResult = { created: [], updated: [], skipped: [], errors: [] }
  if (!bots) {
    result.errors.push('BotController unavailable')
    return result
  }
  const existingByName = new Map(bots.list().map((bot) => [bot.name.trim().toLowerCase(), bot]))
  for (const spec of VOCALOID_BOT_SPECS) {
    const key = spec.name.trim().toLowerCase()
    const existing = existingByName.get(key)
    const launch = buildSpecLaunch(spec)
    if (!existing) {
      try {
        const created = await bots.create({
          name: spec.name,
          agent: spec.agent,
          avatarColor: spec.avatarColor,
          ...(launch ? { launch } : {})
        })
        const folder = created.folder || botFolderName(created.name)
        const soulPath = resolveBotSoulPath(folder)
        await mkdir(join(homedir(), '.orca', 'bots', folder), { recursive: true })
        await writeFile(soulPath, `${spec.soul}\n`, 'utf8')
        result.created.push(spec.name)
      } catch (error) {
        result.errors.push(
          `${spec.name}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
      continue
    }
    const folder = existing.folder || botFolderName(existing.name)
    const soulPath = resolveBotSoulPath(folder)
    const currentSoul = await readTextSafe(soulPath)
    const isPlaceholder = currentSoul.trim().length < 220 || currentSoul.includes('help debug')
    const needsMetadataSync =
      existing.paused ||
      (!existing.launch && launch !== undefined) ||
      Boolean(options.overwriteSouls)
    if (options.overwriteSouls || isPlaceholder || needsMetadataSync) {
      try {
        if (existing.paused || (!existing.launch && launch !== undefined)) {
          await bots.update(existing.id, {
            paused: false,
            ...(!existing.launch && launch ? { launch } : {})
          })
        }
        if (options.overwriteSouls || isPlaceholder) {
          await mkdir(join(homedir(), '.orca', 'bots', folder), { recursive: true })
          await writeFile(soulPath, `${spec.soul}\n`, 'utf8')
        }
        result.updated.push(spec.name)
      } catch (error) {
        result.errors.push(
          `${spec.name}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    } else {
      result.skipped.push(spec.name)
    }
  }
  return result
}
