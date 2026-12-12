import { BrowserWindow, Notification } from 'electron'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  MemoryAutoDreamResult,
  MemoryBackendJobStatus,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile
} from '../../shared/orchestration-board/orchestration-board-types'
import { showDesktopNotification } from '../notifications/desktop-notification'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { orchestrationBoardStore } from './orchestration-board-store'

const MEMORY_JOB_CHANNEL = 'orchestrationBoard:memoryJobChanged'

let currentMemoryJob: MemoryBackendJobStatus = {
  id: null,
  running: false,
  kind: null
}

function memoryKitBin(): string {
  return join(homedir(), '.local', 'bin', 'memory-kit')
}

function basicMemoryConfigPath(): string {
  return join(homedir(), '.basic-memory', 'config.json')
}

function cleanMemoryCliError(stderr: string, stdout: string, fallback: string): string {
  const lines = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !(line.startsWith('Fetching ') && line.includes('files:')) &&
        !line.includes('unauthenticated requests to the HF Hub') &&
        !line.includes('Please set a HF_TOKEN')
    )
  const picked = lines.slice(-3).join(' · ')
  return (picked || stderr || stdout || fallback).trim().slice(0, 320)
}

function broadcastMemoryJob(job: MemoryBackendJobStatus, status: MemoryBackendRuntimeStatus): void {
  const payload = { job, status }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(MEMORY_JOB_CHANNEL, payload)
    }
  }
}

function notifyMemoryJobCompletion(title: string, body: string): void {
  if (isBackgroundLaunch() || !Notification.isSupported()) {
    return
  }
  try {
    const notification = new Notification({ title, body })
    void showDesktopNotification(notification)
  } catch {
    // Desktop notifications are best-effort; renderer toast still fires via IPC.
  }
}

export function getMemoryBackendJobStatus(): MemoryBackendJobStatus {
  return { ...currentMemoryJob }
}

export async function getMemoryBackendStatus(): Promise<MemoryBackendRuntimeStatus> {
  try {
    const res = await runProcess({
      program: memoryKitBin(),
      args: ['status'],
      timeoutMs: 8000
    })
    if (res.code === 0 && res.stdout.trim()) {
      const parsed = JSON.parse(res.stdout) as Partial<MemoryBackendRuntimeStatus>
      return {
        provider: parsed.provider ?? 'fastembed',
        model: parsed.model ?? 'unknown',
        apiBase: parsed.apiBase ?? null,
        rerankerEnabled: Boolean(parsed.rerankerEnabled),
        rerankerModel: parsed.rerankerModel ?? '',
        activeL2Notes: parsed.activeL2Notes ?? 0
      }
    }
  } catch {
    // Fall back to direct config read below.
  }
  try {
    const raw = JSON.parse(await readFile(basicMemoryConfigPath(), 'utf8')) as Record<
      string,
      unknown
    >
    return {
      provider: String(raw.semantic_embedding_provider ?? 'fastembed'),
      model: String(raw.semantic_embedding_model ?? 'unknown'),
      apiBase:
        typeof raw.semantic_embedding_api_base === 'string'
          ? raw.semantic_embedding_api_base
          : null,
      rerankerEnabled: Boolean(raw.reranker_enabled),
      rerankerModel: String(raw.reranker_model ?? ''),
      activeL2Notes: 0
    }
  } catch {
    return {
      provider: 'fastembed',
      model: 'unconfigured',
      apiBase: null,
      rerankerEnabled: false,
      rerankerModel: '',
      activeL2Notes: 0
    }
  }
}

export async function applyMemoryBackendProfile(input: {
  embeddingProfile: MemoryEmbeddingProfile
  httpEndpoint: string
  rerankerEnabled: boolean
  reindex: boolean
}): Promise<{
  ok: boolean
  async?: boolean
  status: MemoryBackendRuntimeStatus
  job: MemoryBackendJobStatus
  message: string
}> {
  await orchestrationBoardStore.mutate((prev) => ({
    ...prev,
    memory: {
      ...prev.memory,
      embeddingProfile: input.embeddingProfile,
      httpEndpoint: input.httpEndpoint,
      rerankerEnabled: input.rerankerEnabled
    }
  }))
  const baseArgs = [
    'profile',
    input.embeddingProfile,
    '--reranker',
    input.rerankerEnabled ? 'on' : 'off'
  ]
  if (input.embeddingProfile === 'internal-http' && input.httpEndpoint.trim()) {
    baseArgs.push('--endpoint', input.httpEndpoint.trim())
  }
  try {
    const saveRes = await runProcess({
      program: memoryKitBin(),
      args: baseArgs,
      timeoutMs: 12_000
    })
    const status = await getMemoryBackendStatus()
    if (saveRes.code !== 0) {
      return {
        ok: false,
        status,
        job: getMemoryBackendJobStatus(),
        message: cleanMemoryCliError(saveRes.stderr, saveRes.stdout, '切换记忆配置失败')
      }
    }
    if (!input.reindex) {
      return {
        ok: true,
        async: false,
        status,
        job: getMemoryBackendJobStatus(),
        message: `已更新本机 Basic Memory 配置为 ${status.model}`
      }
    }
    if (currentMemoryJob.running) {
      return {
        ok: true,
        async: true,
        status,
        job: getMemoryBackendJobStatus(),
        message: '已有向量索引重建任务正在后台执行，完成后将通知你'
      }
    }

    const jobId = `mem-reindex-${Date.now().toString(36)}`
    currentMemoryJob = {
      id: jobId,
      running: true,
      kind: 'reindex',
      profile: input.embeddingProfile,
      model: status.model,
      startedAt: Date.now(),
      message: `正在后台应用 ${status.model} 并重建向量索引…`
    }
    broadcastMemoryJob(currentMemoryJob, status)

    void (async () => {
      let ok = false
      let message = ''
      try {
        const reindexRes = await runProcess({
          program: memoryKitBin(),
          args: [...baseArgs, '--reindex'],
          timeoutMs: 10 * 60_000
        })
        const latestStatus = await getMemoryBackendStatus()
        if (reindexRes.code === 0) {
          ok = true
          message = `向量索引重建完成：已切换为 ${latestStatus.model}`
        } else {
          message = cleanMemoryCliError(reindexRes.stderr, reindexRes.stdout, '向量索引重建失败')
        }
        currentMemoryJob = {
          ...currentMemoryJob,
          id: jobId,
          running: false,
          finishedAt: Date.now(),
          ok,
          model: latestStatus.model,
          message
        }
        broadcastMemoryJob(currentMemoryJob, latestStatus)
        notifyMemoryJobCompletion(
          ok ? 'Basic Memory 向量索引重建完成' : 'Basic Memory 向量索引重建失败',
          message
        )
      } catch (error) {
        const latestStatus = await getMemoryBackendStatus()
        message = error instanceof Error ? error.message : String(error)
        currentMemoryJob = {
          ...currentMemoryJob,
          id: jobId,
          running: false,
          finishedAt: Date.now(),
          ok: false,
          model: latestStatus.model,
          message
        }
        broadcastMemoryJob(currentMemoryJob, latestStatus)
        notifyMemoryJobCompletion('Basic Memory 向量索引重建失败', message)
      }
    })()

    return {
      ok: true,
      async: true,
      status,
      job: getMemoryBackendJobStatus(),
      message: `配置已保存（${status.model}），正在后台重建向量索引，可关闭弹窗先处理其他任务`
    }
  } catch (error) {
    const status = await getMemoryBackendStatus()
    return {
      ok: false,
      status,
      job: getMemoryBackendJobStatus(),
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function runMemoryAutoDream(force: boolean): Promise<MemoryAutoDreamResult> {
  try {
    const res = await runProcess({
      program: memoryKitBin(),
      args: force ? ['dream', '--force'] : ['dream'],
      timeoutMs: 90_000
    })
    if (res.code !== 0) {
      return {
        ok: false,
        ran: false,
        compactedCount: 0,
        overWatermarkNotes: [],
        reindexed: false,
        message: (res.stderr || res.stdout || 'autoDream 执行失败').trim().slice(0, 240)
      }
    }
    const parsed = JSON.parse(res.stdout) as {
      ran?: boolean
      compactedCount?: number
      overWatermarkNotes?: string[]
      reindexed?: boolean
      reason?: string
    }
    return {
      ok: true,
      ran: Boolean(parsed.ran),
      compactedCount: parsed.compactedCount ?? 0,
      overWatermarkNotes: parsed.overWatermarkNotes ?? [],
      reindexed: Boolean(parsed.reindexed),
      message: parsed.ran
        ? `整理完成：去重 ${parsed.compactedCount ?? 0} 篇，超 80% 水位 ${parsed.overWatermarkNotes?.length ?? 0} 篇`
        : `未达自动触发阈值（${parsed.reason ?? '24h & >=5 会话'}）`
    }
  } catch (error) {
    return {
      ok: false,
      ran: false,
      compactedCount: 0,
      overWatermarkNotes: [],
      reindexed: false,
      message: error instanceof Error ? error.message : String(error)
    }
  }
}
