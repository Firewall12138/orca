import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import type {
  MemoryAutoDreamResult,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile
} from '../../shared/orchestration-board/orchestration-board-types'
import { orchestrationBoardStore } from './orchestration-board-store'

function memoryKitBin(): string {
  return join(homedir(), '.local', 'bin', 'memory-kit')
}

function basicMemoryConfigPath(): string {
  return join(homedir(), '.basic-memory', 'config.json')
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
}): Promise<{ ok: boolean; status: MemoryBackendRuntimeStatus; message: string }> {
  await orchestrationBoardStore.mutate((prev) => ({
    ...prev,
    memory: {
      ...prev.memory,
      embeddingProfile: input.embeddingProfile,
      httpEndpoint: input.httpEndpoint,
      rerankerEnabled: input.rerankerEnabled
    }
  }))
  const args = [
    'profile',
    input.embeddingProfile,
    '--reranker',
    input.rerankerEnabled ? 'on' : 'off'
  ]
  if (input.embeddingProfile === 'internal-http' && input.httpEndpoint.trim()) {
    args.push('--endpoint', input.httpEndpoint.trim())
  }
  if (input.reindex) {
    args.push('--reindex')
  }
  try {
    const res = await runProcess({
      program: memoryKitBin(),
      args,
      timeoutMs: input.reindex ? 120_000 : 12_000
    })
    const status = await getMemoryBackendStatus()
    if (res.code !== 0) {
      return {
        ok: false,
        status,
        message: (res.stderr || res.stdout || '切换记忆配置失败').trim().slice(0, 260)
      }
    }
    return {
      ok: true,
      status,
      message: input.reindex
        ? `已应用 ${status.model} 并完成向量索引重建`
        : `已更新本机 Basic Memory 配置为 ${status.model}`
    }
  } catch (error) {
    const status = await getMemoryBackendStatus()
    return {
      ok: false,
      status,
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
