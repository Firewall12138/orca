import { app, BrowserWindow } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { createInitialOrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-defaults'
import { normalizeOrchestrationBotConfig } from '../../shared/orchestration-board/orchestration-bot-config'
import { publishMainBoardBotConfig } from '../../shared/orchestration-board/orchestration-bot-visibility-bridge'
import { detectLegacyVocaloidPresetUsage } from './orchestration-board-bot-presets'
import {
  mergeUniversalAgentCatalog,
  modelChoiceFromSessionOption,
  normalizeAgentVisibilityPreferences
} from '../../shared/orchestration-board/orchestration-agent-catalog'
import {
  healDuplicateRunningSessionOwners,
  healGhostRunningSubtasks,
  healOrphanedBusySlots
} from '../../shared/orchestration-board/orchestration-session-ownership'
import { healLegacyMergedBigTasks } from '../../shared/orchestration-board/orchestration-board-archive'
import { healSharedSessionSubtasks } from '../../shared/orchestration-board/orchestration-shared-session-heal'
import { ensureBoardRoutingProfiles } from '../../shared/orchestration-board/orchestration-routing-profile'
import { pruneStaleMergeSuggestions } from '../../shared/orchestration-board/orchestration-merge-advisor'
import type {
  AgentCatalogItem,
  AgentModelChoice,
  OrchestrationBoardState,
  RichAttachment
} from '../../shared/orchestration-board/orchestration-board-types'
import { agentModelCatalogStore } from '../native-chat/agent-model-catalog/agent-model-catalog-store'
import { detectInstalledAgentsWithShellPathHydration } from '../preflight/installed-agent-detection'
import { parseTraeModelListing } from '../trae/trae-model-catalog'

const STATE_CHANNEL = 'orchestrationBoard:stateChanged'

function boardDataDir(): string {
  return join(app.getPath('userData'), 'orchestration-board')
}

export function boardAttachmentsDir(): string {
  return join(boardDataDir(), 'attachments')
}

export function boardMikuRoutesDir(): string {
  return join(boardDataDir(), 'miku-routes')
}

export function boardExternalWaitsInboxDir(): string {
  return join(boardDataDir(), 'external-waits-inbox')
}

export function boardFeishuSecretPath(): string {
  return join(boardDataDir(), 'feishu-secret.enc')
}

function boardStateFilePath(): string {
  return join(boardDataDir(), 'state.json')
}

function mergeProbeScriptsWithBuiltIns(
  persisted: readonly OrchestrationBoardState['probeScripts'][number][] | undefined,
  builtIns: readonly OrchestrationBoardState['probeScripts'][number][]
): OrchestrationBoardState['probeScripts'] {
  if (!persisted?.length) {
    return [...builtIns]
  }
  const persistedIds = new Set(persisted.map((item) => item.id))
  const missingBuiltIns = builtIns.filter((item) => item.builtIn && !persistedIds.has(item.id))
  return [...missingBuiltIns, ...persisted]
}

function mergeWithDefaults(raw: Partial<OrchestrationBoardState>): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  const legacyPresetEnabled =
    raw.botConfig === undefined ? detectLegacyVocaloidPresetUsage(raw) : false
  return {
    ...base,
    ...raw,
    autoAdvanceQueue: raw.autoAdvanceQueue ?? true,
    floatingTriggersEnabled: raw.floatingTriggersEnabled ?? true,
    hiddenWorktreeIds: Array.isArray(raw.hiddenWorktreeIds) ? raw.hiddenWorktreeIds : [],
    mergeAdvisor: {
      lastScannedAt: raw.mergeAdvisor?.lastScannedAt ?? null,
      lastBoardFingerprint: raw.mergeAdvisor?.lastBoardFingerprint ?? null,
      suggestions: Array.isArray(raw.mergeAdvisor?.suggestions) ? raw.mergeAdvisor.suggestions : [],
      dismissedPairKeys: Array.isArray(raw.mergeAdvisor?.dismissedPairKeys)
        ? raw.mergeAdvisor.dismissedPairKeys
        : []
    },
    feishu: { ...base.feishu, ...raw.feishu },
    memory: { ...base.memory, ...raw.memory },
    redlines: {
      global: raw.redlines?.global?.length ? raw.redlines.global : base.redlines.global,
      repoByPath: raw.redlines?.repoByPath ?? {}
    },
    vocaloidRoster: raw.vocaloidRoster?.length ? raw.vocaloidRoster : base.vocaloidRoster,
    botConfig: normalizeOrchestrationBotConfig(raw.botConfig, legacyPresetEnabled),
    probeScripts: mergeProbeScriptsWithBuiltIns(raw.probeScripts, base.probeScripts),
    agentCatalog: mergeUniversalAgentCatalog({ persisted: raw.agentCatalog }),
    agentPreferences: normalizeAgentVisibilityPreferences(raw.agentPreferences)
  }
}

async function discoverTraeModels(): Promise<AgentCatalogItem['models'] | null> {
  const candidates = [
    'traecli',
    join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'traecli.exe' : 'traecli')
  ]
  for (const bin of candidates) {
    try {
      const res = await runProcess({
        program: bin,
        args: ['models', '--json'],
        timeoutMs: 6000
      })
      if (res.code !== 0) {
        continue
      }
      const parsed = parseTraeModelListing(res.stdout)
      if (parsed.length > 0) {
        return parsed.map(modelChoiceFromSessionOption)
      }
    } catch {
      // Try next binary candidate.
    }
  }
  return null
}

function collectLiveModelsFromCatalogStore(): Map<string, AgentModelChoice[]> {
  const bestByAgent = new Map<string, { at: number; count: number; models: AgentModelChoice[] }>()
  for (const entry of agentModelCatalogStore.listEntries()) {
    if (!entry.models.length || entry.unavailable) {
      continue
    }
    const at = entry.live?.at ?? entry.discovered?.at ?? 0
    const prev = bestByAgent.get(entry.agent)
    if (
      !prev ||
      entry.models.length > prev.count ||
      (entry.models.length === prev.count && at > prev.at)
    ) {
      bestByAgent.set(entry.agent, {
        at,
        count: entry.models.length,
        models: entry.models.map(modelChoiceFromSessionOption)
      })
    }
  }
  return new Map([...bestByAgent.entries()].map(([agent, info]) => [agent, info.models]))
}

class OrchestrationBoardStore {
  private state: OrchestrationBoardState | null = null
  private loadPromise: Promise<OrchestrationBoardState> | null = null
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<
    (state: OrchestrationBoardState, prev: OrchestrationBoardState) => void
  >()

  async getState(): Promise<OrchestrationBoardState> {
    if (this.state) {
      return this.state
    }
    if (!this.loadPromise) {
      this.loadPromise = this.loadFromDisk()
    }
    return this.loadPromise
  }

  /** Synchronous read of already-loaded state for decoupled role resolution without forcing disk IO. */
  peekState(): OrchestrationBoardState | null {
    return this.state
  }

  private async loadFromDisk(): Promise<OrchestrationBoardState> {
    await mkdir(boardDataDir(), { recursive: true })
    let loaded: OrchestrationBoardState
    try {
      const rawText = await readFile(boardStateFilePath(), 'utf8')
      loaded = mergeWithDefaults(JSON.parse(rawText) as Partial<OrchestrationBoardState>)
    } catch {
      loaded = createInitialOrchestrationBoardState()
    }
    const now = Date.now()
    const sharedHealed = healSharedSessionSubtasks(
      healLegacyMergedBigTasks(
        healDuplicateRunningSessionOwners(
          healGhostRunningSubtasks(healOrphanedBusySlots(loaded, now), now, 0),
          now
        ),
        now
      ),
      now
    ).state
    const healed = pruneStaleMergeSuggestions(ensureBoardRoutingProfiles(sharedHealed, now))
    if (healed !== loaded) {
      await this.persist(healed)
    }
    this.state = healed
    publishMainBoardBotConfig(healed.botConfig)
    void this.refreshAgentCatalog()
    return healed
  }

  async refreshAgentCatalog(): Promise<OrchestrationBoardState> {
    await this.getState()
    const [installedList, traeModels] = await Promise.all([
      detectInstalledAgentsWithShellPathHydration().catch(() => [] as string[]),
      discoverTraeModels()
    ])
    const liveModelsByAgent = collectLiveModelsFromCatalogStore()
    if (traeModels && !liveModelsByAgent.has('trae')) {
      liveModelsByAgent.set('trae', traeModels)
    }
    const installedAgents = new Set(installedList)
    if (traeModels) {
      installedAgents.add('trae')
    }
    return this.mutate((prev) => ({
      ...prev,
      agentCatalog: mergeUniversalAgentCatalog({
        persisted: prev.agentCatalog,
        liveModelsByAgent,
        installedAgents: installedAgents.size > 0 ? installedAgents : undefined
      })
    }))
  }

  async replaceState(next: OrchestrationBoardState): Promise<OrchestrationBoardState> {
    return this.mutate((prev) => {
      if ((prev.revision ?? 0) !== (next.revision ?? 0)) {
        throw new Error('BOARD_REVISION_CONFLICT: 看板已更新，请重新确认')
      }
      return next
    })
  }

  async mutate(
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ): Promise<OrchestrationBoardState> {
    const operation = this.writeQueue.then(async () => {
      const prev = await this.getState()
      const next = updater(prev)
      if (next === prev) {
        return prev
      }
      const saved = pruneStaleMergeSuggestions({ ...next, revision: (prev.revision ?? 0) + 1 })
      await this.persist(saved)
      this.state = saved
      publishMainBoardBotConfig(saved.botConfig)
      this.broadcast(saved, prev)
      return saved
    })
    this.writeQueue = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  onChanged(
    listener: (state: OrchestrationBoardState, prev: OrchestrationBoardState) => void
  ): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async saveAttachmentDataUrl(input: {
    name: string
    mimeType: string
    dataUrl: string
    kind: 'image' | 'file'
  }): Promise<RichAttachment> {
    await mkdir(boardAttachmentsDir(), { recursive: true })
    const safeName = input.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'attachment.bin'
    const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const targetPath = join(boardAttachmentsDir(), `${id}-${safeName}`)
    const base64Idx = input.dataUrl.indexOf('base64,')
    const rawBytes =
      base64Idx !== -1
        ? Buffer.from(input.dataUrl.slice(base64Idx + 7), 'base64')
        : Buffer.from(input.dataUrl, 'utf8')
    await writeFile(targetPath, rawBytes)
    return {
      id,
      kind: input.kind,
      name: input.name || safeName,
      mimeType: input.mimeType || 'application/octet-stream',
      path: targetPath,
      ...(input.kind === 'image' && rawBytes.byteLength <= 512 * 1024
        ? { previewDataUrl: input.dataUrl }
        : {}),
      sizeBytes: rawBytes.byteLength
    }
  }

  private async persist(next: OrchestrationBoardState): Promise<void> {
    const filePath = boardStateFilePath()
    const tmpPath = `${filePath}.${Date.now()}.tmp`
    const serialized = `${JSON.stringify(next, null, 2)}\n`
    await mkdir(boardDataDir(), { recursive: true })
    await writeFile(tmpPath, serialized, 'utf8')
    await rename(tmpPath, filePath)
  }

  private broadcast(next: OrchestrationBoardState, prev: OrchestrationBoardState): void {
    for (const listener of this.listeners) {
      listener(next, prev)
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(STATE_CHANNEL, next)
      }
    }
  }
}

export const orchestrationBoardStore = new OrchestrationBoardStore()
