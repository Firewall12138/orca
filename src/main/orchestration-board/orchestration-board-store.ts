import { app, BrowserWindow } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  createInitialOrchestrationBoardState,
  DEFAULT_AGENT_CATALOG
} from '../../shared/orchestration-board/orchestration-board-defaults'
import type {
  AgentCatalogItem,
  OrchestrationBoardState,
  RichAttachment
} from '../../shared/orchestration-board/orchestration-board-types'
import { parseTraeModelListing } from '../trae/trae-model-catalog'

const STATE_CHANNEL = 'orchestrationBoard:stateChanged'

function boardDataDir(): string {
  return join(app.getPath('userData'), 'orchestration-board')
}

export function boardAttachmentsDir(): string {
  return join(boardDataDir(), 'attachments')
}

export function boardFeishuSecretPath(): string {
  return join(boardDataDir(), 'feishu-secret.enc')
}

function boardStateFilePath(): string {
  return join(boardDataDir(), 'state.json')
}

function mergeWithDefaults(raw: Partial<OrchestrationBoardState>): OrchestrationBoardState {
  const base = createInitialOrchestrationBoardState()
  return {
    ...base,
    ...raw,
    feishu: { ...base.feishu, ...raw.feishu },
    memory: { ...base.memory, ...raw.memory },
    redlines: {
      global: raw.redlines?.global?.length ? raw.redlines.global : base.redlines.global,
      repoByPath: raw.redlines?.repoByPath ?? {}
    },
    vocaloidRoster: raw.vocaloidRoster?.length ? raw.vocaloidRoster : base.vocaloidRoster,
    probeScripts: raw.probeScripts?.length ? raw.probeScripts : base.probeScripts,
    agentCatalog: raw.agentCatalog?.length ? raw.agentCatalog : DEFAULT_AGENT_CATALOG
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
        return parsed.map((row) => ({
          id: row.id,
          label: row.label,
          efforts:
            row.efforts.length > 0
              ? row.efforts.map((entry) => entry.value)
              : ['low', 'medium', 'high', 'xhigh', 'max'],
          defaultEffort: row.defaultEffort ?? 'high',
          supportsMaxContext: Boolean(row.contextSizes && row.contextSizes.length > 1)
        }))
      }
    } catch {
      // Try next binary candidate.
    }
  }
  return null
}

class OrchestrationBoardStore {
  private state: OrchestrationBoardState | null = null
  private loadPromise: Promise<OrchestrationBoardState> | null = null
  private writeQueue: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<(state: OrchestrationBoardState) => void>()

  async getState(): Promise<OrchestrationBoardState> {
    if (this.state) {
      return this.state
    }
    if (!this.loadPromise) {
      this.loadPromise = this.loadFromDisk()
    }
    return this.loadPromise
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
    this.state = loaded
    void this.refreshAgentCatalog()
    return loaded
  }

  async refreshAgentCatalog(): Promise<OrchestrationBoardState> {
    const current = await this.getState()
    const traeModels = await discoverTraeModels()
    if (!traeModels) {
      return current
    }
    return this.mutate((prev) => ({
      ...prev,
      agentCatalog: prev.agentCatalog.map((item) =>
        item.id === 'trae' ? { ...item, available: true, models: traeModels } : item
      )
    }))
  }

  async replaceState(next: OrchestrationBoardState): Promise<OrchestrationBoardState> {
    this.state = next
    await this.persist(next)
    this.broadcast(next)
    return next
  }

  async mutate(
    updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
  ): Promise<OrchestrationBoardState> {
    const prev = await this.getState()
    const next = updater(prev)
    if (next === prev) {
      return prev
    }
    return this.replaceState(next)
  }

  onChanged(listener: (state: OrchestrationBoardState) => void): () => void {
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

  private persist(next: OrchestrationBoardState): Promise<void> {
    const filePath = boardStateFilePath()
    const tmpPath = `${filePath}.${Date.now()}.tmp`
    const serialized = `${JSON.stringify(next, null, 2)}\n`
    this.writeQueue = this.writeQueue
      .then(async () => {
        await mkdir(boardDataDir(), { recursive: true })
        await writeFile(tmpPath, serialized, 'utf8')
        await rename(tmpPath, filePath)
      })
      .catch((error) => {
        console.warn('[orchestration-board] persist failed:', error)
      })
    return this.writeQueue
  }

  private broadcast(next: OrchestrationBoardState): void {
    for (const listener of this.listeners) {
      listener(next)
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(STATE_CHANNEL, next)
      }
    }
  }
}

export const orchestrationBoardStore = new OrchestrationBoardStore()
