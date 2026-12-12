import { app } from 'electron'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  SessionTrashItem,
  SessionTrashRecordInput,
  SessionTrashRestoreResult
} from '../../shared/session-trash/session-trash-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { Store } from '../persistence/loading-store/store'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const MAX_CLOSED_CARDS = 120

type SessionTrashDiskMeta = {
  dismissedSessionIds: string[]
  closedCards: SessionTrashItem[]
}

function trashMetaPath(): string {
  return join(app.getPath('userData'), 'session-trash-meta.json')
}

function pendingAutoRestorePath(): string {
  return join(app.getPath('userData'), 'session-trash-pending-restore.json')
}

async function readTrashMeta(): Promise<SessionTrashDiskMeta> {
  try {
    const raw = JSON.parse(await readFile(trashMetaPath(), 'utf8')) as Partial<SessionTrashDiskMeta>
    return {
      dismissedSessionIds: Array.isArray(raw.dismissedSessionIds)
        ? raw.dismissedSessionIds.filter((id): id is string => typeof id === 'string')
        : [],
      closedCards: Array.isArray(raw.closedCards) ? raw.closedCards : []
    }
  } catch {
    return { dismissedSessionIds: [], closedCards: [] }
  }
}

async function writeTrashMeta(meta: SessionTrashDiskMeta): Promise<void> {
  const target = trashMetaPath()
  await mkdir(app.getPath('userData'), { recursive: true })
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  await rename(temp, target)
}

function resolveWorkspaceLabel(store: Store | undefined, workspaceId: string): string {
  const metaName = store?.getWorktreeMeta(workspaceId)?.displayName?.trim()
  if (metaName) {
    return metaName
  }
  const folder = store
    ?.getFolderWorkspaces?.()
    .find((fw) => folderWorkspaceKey(fw.id) === workspaceId || fw.id === workspaceId)
  if (folder?.name?.trim()) {
    return folder.name.trim()
  }
  const sep = workspaceId.indexOf('::')
  if (sep !== -1) {
    return basename(workspaceId.slice(sep + 2)) || workspaceId
  }
  return workspaceId
}

function cleanSnippet(value: string | null | undefined, maxLen = 140): string | undefined {
  const normalized = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return undefined
  }
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen - 1)}…` : normalized
}

export async function listSessionTrashItems(
  store: Store | undefined,
  runtime: OrcaRuntimeService | undefined
): Promise<SessionTrashItem[]> {
  if (runtime) {
    await runtime.restoreStructuredAgentSessionTabs().catch(() => undefined)
  }
  const meta = await readTrashMeta()
  const dismissed = new Set(meta.dismissedSessionIds)
  const items: SessionTrashItem[] = [...meta.closedCards]
  const recordStore = readAgentSessionRecordStore()
  if (recordStore) {
    const visibleTabs = recordStore.getVisibleSessionTabIndex?.()
    const visibleSessionIds = new Set(visibleTabs?.sessionIds ?? [])
    const records = recordStore.listRecords()
    for (const record of records) {
      if (dismissed.has(record.sessionId)) {
        continue
      }
      if (visibleSessionIds.has(record.sessionId)) {
        continue
      }
      const workspaceId = record.location?.workspaceId
      if (!workspaceId) {
        continue
      }
      const title =
        cleanSnippet(record.conversationName, 84) ||
        cleanSnippet(record.lastTurn?.prompt, 84) ||
        `未命名对话 (${record.provider})`
      const preview = cleanSnippet(record.lastTurn?.reply || record.lastTurn?.prompt, 150)
      items.push({
        id: `session:${record.sessionId}`,
        kind: 'agent-session',
        sessionId: record.sessionId,
        workspaceId,
        workspaceLabel: resolveWorkspaceLabel(store, workspaceId),
        title,
        agent: record.provider,
        preview,
        closedAt: record.updatedAt,
        updatedAt: record.updatedAt
      })
    }
  }
  return items.sort((a, b) => b.closedAt - a.closedAt)
}

export async function recordClosedCardToTrash(
  input: SessionTrashRecordInput
): Promise<SessionTrashItem> {
  const now = Date.now()
  const item: SessionTrashItem = {
    id: `card:${input.kind}:${now.toString(36)}:${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind,
    workspaceId: input.workspaceId,
    workspaceLabel: input.workspaceLabel || input.workspaceId,
    title: cleanSnippet(input.title, 84) || input.kind,
    url: input.url,
    filePath: input.filePath,
    cwd: input.cwd,
    closedAt: now,
    updatedAt: now
  }
  const meta = await readTrashMeta()
  const deduped = meta.closedCards.filter(
    (entry) =>
      !(
        entry.kind === item.kind &&
        entry.workspaceId === item.workspaceId &&
        ((item.url && entry.url === item.url) ||
          (item.filePath && entry.filePath === item.filePath))
      )
  )
  meta.closedCards = [item, ...deduped].slice(0, MAX_CLOSED_CARDS)
  await writeTrashMeta(meta)
  return item
}

export async function restoreSessionTrashItem(
  store: Store | undefined,
  runtime: OrcaRuntimeService | undefined,
  itemId: string
): Promise<SessionTrashRestoreResult> {
  const meta = await readTrashMeta()
  if (itemId.startsWith('session:')) {
    const sessionId = itemId.slice('session:'.length)
    if (!runtime) {
      return { ok: false, error: 'Orca runtime unavailable' }
    }
    await runtime.restoreStructuredAgentSessionTabs().catch(() => undefined)
    const recordStore = readAgentSessionRecordStore()
    const record = recordStore?.getRecord(sessionId)
    if (!record) {
      return { ok: false, error: '未找到该对话记录' }
    }
    const workspaceId = record.location?.workspaceId
    if (!workspaceId) {
      return { ok: false, error: '该对话缺少原工作区信息' }
    }
    await runtime.publishStructuredAgentSessionTab({
      person: 'owner',
      workspaceId,
      sessionId,
      agent: record.provider,
      activate: true
    })
    runtime.focusLaunchedChatInHostWindow(workspaceId, sessionId)
    if (meta.dismissedSessionIds.includes(sessionId)) {
      meta.dismissedSessionIds = meta.dismissedSessionIds.filter((id) => id !== sessionId)
      await writeTrashMeta(meta)
    }
    return {
      ok: true,
      item: {
        id: itemId,
        kind: 'agent-session',
        sessionId,
        workspaceId,
        workspaceLabel: resolveWorkspaceLabel(store, workspaceId),
        title: cleanSnippet(record.conversationName, 84) || sessionId,
        agent: record.provider,
        closedAt: record.updatedAt,
        updatedAt: record.updatedAt
      }
    }
  }
  const card = meta.closedCards.find((entry) => entry.id === itemId)
  if (!card) {
    return { ok: false, error: '回收站中已不存在该条目' }
  }
  meta.closedCards = meta.closedCards.filter((entry) => entry.id !== itemId)
  await writeTrashMeta(meta)
  return { ok: true, item: card }
}

export async function purgeSessionTrashItem(itemId: string): Promise<void> {
  const meta = await readTrashMeta()
  if (itemId.startsWith('session:')) {
    const sessionId = itemId.slice('session:'.length)
    if (!meta.dismissedSessionIds.includes(sessionId)) {
      meta.dismissedSessionIds = [sessionId, ...meta.dismissedSessionIds].slice(0, 500)
    }
  } else {
    meta.closedCards = meta.closedCards.filter((entry) => entry.id !== itemId)
  }
  await writeTrashMeta(meta)
}

export async function clearSessionTrash(
  store: Store | undefined,
  runtime: OrcaRuntimeService | undefined
): Promise<void> {
  const items = await listSessionTrashItems(store, runtime)
  const meta = await readTrashMeta()
  const dismissed = new Set(meta.dismissedSessionIds)
  for (const item of items) {
    if (item.kind === 'agent-session' && item.sessionId) {
      dismissed.add(item.sessionId)
    }
  }
  await writeTrashMeta({
    dismissedSessionIds: [...dismissed].slice(0, 500),
    closedCards: []
  })
}

export async function runPendingSessionAutoRestores(
  store: Store | undefined,
  runtime: OrcaRuntimeService | undefined
): Promise<void> {
  if (!runtime) {
    return
  }
  let pendingIds: string[] = []
  try {
    const raw = JSON.parse(await readFile(pendingAutoRestorePath(), 'utf8')) as unknown
    if (Array.isArray(raw)) {
      pendingIds = raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    }
  } catch {
    return
  }
  if (pendingIds.length === 0) {
    return
  }
  const remaining: string[] = []
  for (const sessionId of pendingIds) {
    const res = await restoreSessionTrashItem(store, runtime, `session:${sessionId}`).catch(() => ({
      ok: false
    }))
    if (!res.ok) {
      remaining.push(sessionId)
    }
  }
  await (remaining.length === 0
    ? unlink(pendingAutoRestorePath()).catch(() => undefined)
    : writeFile(pendingAutoRestorePath(), `${JSON.stringify(remaining, null, 2)}\n`, 'utf8'))
}
