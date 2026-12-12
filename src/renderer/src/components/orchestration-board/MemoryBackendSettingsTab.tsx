import { Loader2, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type {
  MemoryBackendJobStatus,
  MemoryBackendRuntimeStatus,
  MemoryEmbeddingProfile,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'

type MemoryBackendSettingsTabProps = {
  state: OrchestrationBoardState
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}

export function MemoryBackendSettingsTab({
  state,
  onCommitState
}: MemoryBackendSettingsTabProps): React.JSX.Element {
  const [newRedline, setNewRedline] = useState('')
  const [runtimeStatus, setRuntimeStatus] = useState<MemoryBackendRuntimeStatus | null>(null)
  const [jobStatus, setJobStatus] = useState<MemoryBackendJobStatus>({
    id: null,
    running: false,
    kind: null
  })
  const [applying, setApplying] = useState(false)
  const [dreaming, setDreaming] = useState(false)

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      window.api.orchestrationBoard.getMemoryStatus(),
      window.api.orchestrationBoard.getMemoryJobStatus()
    ]).then(([status, job]) => {
      if (!cancelled) {
        setRuntimeStatus(status)
        setJobStatus(job)
      }
    })
    const unsubscribe = window.api.orchestrationBoard.onMemoryJobChanged(({ job, status }) => {
      setJobStatus(job)
      setRuntimeStatus(status)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const updateMemory = (patch: Partial<OrchestrationBoardState['memory']>) => {
    void onCommitState({ ...state, memory: { ...state.memory, ...patch } })
  }

  const handleApplyProfile = async (reindex: boolean) => {
    setApplying(true)
    try {
      const res = await window.api.orchestrationBoard.applyMemoryProfile({
        embeddingProfile: state.memory.embeddingProfile,
        httpEndpoint: state.memory.httpEndpoint,
        rerankerEnabled: state.memory.rerankerEnabled,
        reindex
      })
      setRuntimeStatus(res.status)
      if (res.job) {
        setJobStatus(res.job)
      }
      if (res.ok) {
        if (res.async) {
          toast.info(res.message)
        } else {
          toast.success(res.message)
        }
      } else {
        toast.error(res.message)
      }
    } finally {
      setApplying(false)
    }
  }

  const handleAutoDream = async () => {
    setDreaming(true)
    try {
      const res = await window.api.orchestrationBoard.runAutoDream(true)
      if (res.ok) {
        toast.success(res.message || 'autoDream 整理完成')
      } else {
        toast.error(res.message || 'autoDream 整理失败')
      }
    } finally {
      setDreaming(false)
    }
  }

  const addGlobalRedline = () => {
    const trimmed = newRedline.trim()
    if (!trimmed) {
      return
    }
    void onCommitState({
      ...state,
      redlines: { ...state.redlines, global: [...state.redlines.global, trimmed] }
    })
    setNewRedline('')
  }

  return (
    <div className="scrollbar-sleek flex max-h-[54vh] flex-col gap-4 overflow-y-auto pr-1">
      <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">
            Basic Memory 向量检索后端（直连 ~/.basic-memory/config.json）
          </span>
          {runtimeStatus ? (
            <Badge variant="compactMuted">活跃 L2: {runtimeStatus.activeL2Notes}</Badge>
          ) : null}
        </div>
        {runtimeStatus ? (
          <p className="truncate font-mono text-3xs text-muted-foreground">
            当前生效：{runtimeStatus.provider} · {runtimeStatus.model}
            {runtimeStatus.rerankerEnabled ? ` · Reranker(${runtimeStatus.rerankerModel})` : ''}
          </p>
        ) : null}

        {jobStatus.running ? (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-2xs text-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
            <span className="min-w-0 flex-1">
              正在后台重建向量索引（{jobStatus.model || state.memory.embeddingProfile}
              ），可关闭弹窗继续处理其他任务，完成后将自动通知。
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1">
            <Label variant="settings">Embedding Profile</Label>
            <Select
              value={state.memory.embeddingProfile}
              onValueChange={(val) =>
                updateMemory({ embeddingProfile: val as MemoryEmbeddingProfile })
              }
            >
              <SelectTrigger size="sm" density="compact" className="min-w-0 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  value="bge-zh"
                  description="512 维 · ~90MB · 中文提问 + 中英混排笔记推荐"
                >
                  中文专项（BAAI/bge-small-zh-v1.5）
                </SelectItem>
                <SelectItem
                  value="multilingual-e5-small"
                  description="384 维 · ~220MB · 均衡轻量多语言"
                >
                  多语言轻量（paraphrase-multilingual-MiniLM）
                </SelectItem>
                <SelectItem
                  value="bge-m3"
                  description="1024 维 · ~2.2GB · 多语言高召回，首次下载较慢"
                >
                  多语言高召回（multilingual-e5-large）
                </SelectItem>
                <SelectItem value="internal-http">公司内网 HTTP Embedding API</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label variant="settings">Basic Memory 根目录</Label>
            <Input
              value={state.memory.basicMemoryRoot}
              variant="code"
              density="compact"
              onChange={(event) => updateMemory({ basicMemoryRoot: event.target.value })}
            />
          </div>
        </div>

        {state.memory.embeddingProfile === 'internal-http' ? (
          <Input
            value={state.memory.httpEndpoint}
            variant="code"
            density="compact"
            placeholder="https://internal-embedding.example/v1/embeddings"
            onChange={(event) => updateMemory({ httpEndpoint: event.target.value })}
          />
        ) : null}

        <div className="flex items-center justify-between pt-1">
          <span className="text-2xs text-muted-foreground">启用多语言 Reranker 精排</span>
          <Switch
            checked={state.memory.rerankerEnabled}
            onCheckedChange={(checked) => updateMemory({ rerankerEnabled: checked })}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={dreaming}
            onClick={() => void handleAutoDream()}
          >
            {dreaming ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Sparkles className="size-3" />
            )}
            运行 autoDream 整理
          </Button>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              disabled={applying || jobStatus.running}
              onClick={() => void handleApplyProfile(false)}
            >
              仅保存配置
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={applying || jobStatus.running}
              onClick={() => void handleApplyProfile(true)}
            >
              {applying || jobStatus.running ? <RefreshCw className="size-3 animate-spin" /> : null}
              {jobStatus.running ? '后台重建中…' : '应用并重建索引'}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
        <span className="text-xs font-medium text-foreground">永久级全局安全红线</span>
        <div className="flex flex-col gap-1">
          {state.redlines.global.map((line, idx) => (
            <div
              key={line}
              className="flex items-center justify-between gap-2 rounded border border-border/60 bg-muted/20 px-2.5 py-1.5 text-2xs text-foreground"
            >
              <span className="min-w-0 flex-1">{line}</span>
              <button
                type="button"
                className="text-muted-foreground hover:text-destructive"
                aria-label="移除红线"
                onClick={() =>
                  void onCommitState({
                    ...state,
                    redlines: {
                      ...state.redlines,
                      global: state.redlines.global.filter((_, i) => i !== idx)
                    }
                  })
                }
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-2 pt-1">
          <Input
            value={newRedline}
            density="compact"
            placeholder="追加一条永久红线..."
            className="flex-1"
            onChange={(event) => setNewRedline(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                addGlobalRedline()
              }
            }}
          />
          <Button type="button" size="sm" variant="secondary" onClick={addGlobalRedline}>
            <Plus className="size-3" />
            添加
          </Button>
        </div>
      </div>
    </div>
  )
}
