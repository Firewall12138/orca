import { ArrowLeftRight, ArrowRight, GitMerge, Loader2, RefreshCw, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type {
  MergeSuggestionItem,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'

type FilterMode = 'all' | 'current_req' | 'subtask_merge' | 'big_task_merge'

const EMPTY_SUGGESTIONS: MergeSuggestionItem[] = []

type MergeSuggestionsDialogProps = {
  open: boolean
  state: OrchestrationBoardState
  activeRequirementId: string | null
  onClose: () => void
  onScanNow: () => Promise<void>
  onAcceptSubtaskMerge: (input: {
    sourceId: string
    targetId: string
    reason: string
  }) => Promise<void>
  onAcceptBigTaskMerge: (input: {
    sourceId: string
    targetId: string
    reason: string
  }) => Promise<void>
  onDismiss: (pairKey: string) => Promise<void>
}

function formatScanTime(ts: number | null): string {
  if (!ts) {
    return '尚未巡检'
  }
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export function MergeSuggestionsDialog({
  open,
  state,
  activeRequirementId,
  onClose,
  onScanNow,
  onAcceptSubtaskMerge,
  onAcceptBigTaskMerge,
  onDismiss
}: MergeSuggestionsDialogProps): React.JSX.Element {
  const [filter, setFilter] = useState<FilterMode>('all')
  const [scanning, setScanning] = useState(false)
  const [busyPairKey, setBusyPairKey] = useState<string | null>(null)
  const [flippedKeys, setFlippedKeys] = useState<Record<string, boolean>>({})

  const suggestions = state.mergeAdvisor?.suggestions ?? EMPTY_SUGGESTIONS
  const lastScannedAt = state.mergeAdvisor?.lastScannedAt ?? null

  const counts = useMemo(
    () => ({
      all: suggestions.length,
      currentReq: activeRequirementId
        ? suggestions.filter((item) => item.requirementId === activeRequirementId).length
        : 0,
      subtasks: suggestions.filter((item) => item.kind === 'subtask_merge').length,
      bigTasks: suggestions.filter((item) => item.kind === 'big_task_merge').length
    }),
    [activeRequirementId, suggestions]
  )

  const visibleItems = useMemo(() => {
    if (filter === 'current_req' && activeRequirementId) {
      return suggestions.filter((item) => item.requirementId === activeRequirementId)
    }
    if (filter === 'subtask_merge' || filter === 'big_task_merge') {
      return suggestions.filter((item) => item.kind === filter)
    }
    return suggestions
  }, [activeRequirementId, filter, suggestions])

  const handleScan = async () => {
    if (scanning) {
      return
    }
    setScanning(true)
    try {
      await onScanNow()
    } finally {
      setScanning(false)
    }
  }

  const handleConfirm = async (item: MergeSuggestionItem) => {
    if (busyPairKey) {
      return
    }
    const flipped = Boolean(flippedKeys[item.pairKey])
    const sourceId = flipped ? item.targetId : item.sourceId
    const targetId = flipped ? item.sourceId : item.targetId
    const reason = `合并助手推荐：${item.reason}`
    setBusyPairKey(item.pairKey)
    try {
      await (item.kind === 'subtask_merge'
        ? onAcceptSubtaskMerge({ sourceId, targetId, reason })
        : onAcceptBigTaskMerge({ sourceId, targetId, reason }))
    } finally {
      setBusyPairKey(null)
    }
  }

  const handleDismiss = async (pairKey: string) => {
    if (busyPairKey) {
      return
    }
    setBusyPairKey(pairKey)
    try {
      await onDismiss(pairKey)
    } finally {
      setBusyPairKey(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>合并助手</DialogTitle>
          <DialogDescription>
            后台定期巡检未关闭小任务与大任务，仅给出高置信合并建议，最终决定权始终归你；所有被合并内容都会无损保留在回收站。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs value={filter} onValueChange={(val) => setFilter(val as FilterMode)}>
            <TabsList>
              <TabsTrigger value="all">全部 ({counts.all})</TabsTrigger>
              {activeRequirementId ? (
                <TabsTrigger value="current_req">当前需求 ({counts.currentReq})</TabsTrigger>
              ) : null}
              <TabsTrigger value="subtask_merge">小任务合流 ({counts.subtasks})</TabsTrigger>
              <TabsTrigger value="big_task_merge">大任务合并 ({counts.bigTasks})</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex items-center gap-2">
            <span className="text-2xs text-muted-foreground">
              上次巡检：{formatScanTime(lastScannedAt)}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={scanning}
              onClick={() => void handleScan()}
            >
              {scanning ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <RefreshCw className="size-3" />
              )}
              立即巡检
            </Button>
          </div>
        </div>

        <div className="scrollbar-sleek flex max-h-[55vh] flex-col gap-2.5 overflow-y-auto pr-1">
          {visibleItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <GitMerge className="size-5 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">
                当前分类暂未发现需要合并的小任务或大任务
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const flipped = Boolean(flippedKeys[item.pairKey])
              const sourceLabel = flipped ? item.targetLabel : item.sourceLabel
              const targetLabel = flipped ? item.sourceLabel : item.targetLabel
              const isBusy = busyPairKey === item.pairKey
              return (
                <div
                  key={item.pairKey}
                  className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="compactMuted">
                        {item.kind === 'subtask_merge' ? '小任务合流' : '大任务合并'}
                      </Badge>
                      <Badge variant="compactMuted">{item.requirementName}</Badge>
                      <Badge variant="compactMuted">
                        置信度 {Math.round(item.confidence * 100)}%
                      </Badge>
                    </div>
                    <span className="text-3xs text-muted-foreground">
                      {item.mode === 'llm' ? 'AI 复核' : '规则命中'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/70 bg-muted/25 px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <span className="mr-1 text-3xs text-muted-foreground">并入归档</span>
                      <span className="font-medium text-foreground">{sourceLabel}</span>
                    </div>
                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <span className="mr-1 text-3xs text-muted-foreground">保留推进</span>
                      <span className="font-medium text-foreground">{targetLabel}</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="xs"
                      disabled={busyPairKey !== null}
                      onClick={() =>
                        setFlippedKeys((prev) => ({ ...prev, [item.pairKey]: !flipped }))
                      }
                    >
                      <ArrowLeftRight className="size-3" />
                      互换方向
                    </Button>
                  </div>

                  <p className="text-xs text-muted-foreground">{item.reason}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {item.sharedSignals.map((signal) => (
                        <Badge key={signal} variant="compactMuted">
                          {signal}
                        </Badge>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="xs"
                        disabled={busyPairKey !== null}
                        onClick={() => void handleDismiss(item.pairKey)}
                      >
                        <X className="size-3" />
                        忽略
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        disabled={busyPairKey !== null}
                        onClick={() => void handleConfirm(item)}
                      >
                        {isBusy ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <GitMerge className="size-3" />
                        )}
                        确认合并
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
