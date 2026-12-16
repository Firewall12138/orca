import { ChevronDown, ChevronRight, Loader2, RotateCcw } from 'lucide-react'
import { useState } from 'react'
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
  ArchiveEntryKind,
  ArchiveSnapshotEntry
} from '../../../../shared/orchestration-board/orchestration-board-types'

const KIND_LABELS: Record<ArchiveEntryKind, string> = {
  merged_big_task: '已合并大任务',
  merged_subtask: '已合并小任务',
  absorbed_subtask: '已吸收记忆',
  deleted_subtask: '已删除任务',
  deleted_staging: '已删除待办',
  archived_requirement: '已归档工作区'
}

type ArchiveVaultDialogProps = {
  open: boolean
  entries: readonly ArchiveSnapshotEntry[]
  onClose: () => void
  onRestore: (archiveId: string) => Promise<void>
}

/** Full-snapshot Archive & Recycle Vault: preserves every merged or deleted card for lossless restore. */
export function ArchiveVaultDialog({
  open,
  entries,
  onClose,
  onRestore
}: ArchiveVaultDialogProps): React.JSX.Element {
  const [filter, setFilter] = useState<'all' | ArchiveEntryKind>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)

  const filtered = filter === 'all' ? entries : entries.filter((item) => item.kind === filter)

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>归档与回收站</DialogTitle>
          <DialogDescription>
            所有被合并的大任务、小任务、吸收记忆与已删卡片均保留完整快照，随时可无损捞回。
          </DialogDescription>
        </DialogHeader>

        <Tabs value={filter} onValueChange={(val) => setFilter(val as typeof filter)}>
          <TabsList>
            <TabsTrigger value="all">全部 ({entries.length})</TabsTrigger>
            <TabsTrigger value="archived_requirement">工作区</TabsTrigger>
            <TabsTrigger value="merged_big_task">合并大任务</TabsTrigger>
            <TabsTrigger value="merged_subtask">合并小任务</TabsTrigger>
            <TabsTrigger value="absorbed_subtask">吸收记忆</TabsTrigger>
            <TabsTrigger value="deleted_subtask">已删除</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="scrollbar-sleek flex max-h-[55vh] flex-col gap-2 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">当前分类暂无快照记录</p>
          ) : (
            filtered.map((entry) => {
              const expanded = expandedId === entry.id
              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                      onClick={() => setExpandedId(expanded ? null : entry.id)}
                    >
                      {expanded ? (
                        <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {entry.title}
                          </span>
                          <Badge variant="compactMuted" className="shrink-0">
                            {KIND_LABELS[entry.kind]}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-2xs text-muted-foreground">{entry.reason}</p>
                      </div>
                    </button>

                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="shrink-0"
                      disabled={restoringId !== null}
                      onClick={() => {
                        setRestoringId(entry.id)
                        void onRestore(entry.id).finally(() => setRestoringId(null))
                      }}
                    >
                      {restoringId === entry.id ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <RotateCcw className="size-3" />
                      )}
                      {entry.kind === 'archived_requirement' ? '一键重开' : '无损还原'}
                    </Button>
                  </div>

                  {expanded ? (
                    <div className="rounded-md border border-border/70 bg-muted/25 p-2.5 text-2xs text-muted-foreground">
                      {entry.targetLabel ? (
                        <p className="mb-1 text-foreground">去向：{entry.targetLabel}</p>
                      ) : null}
                      {entry.snapshot.requirementArchive ? (
                        <div className="flex flex-col gap-1">
                          <span>
                            工作区类型：{entry.snapshot.requirementArchive.workspaceKind} · 分支：
                            {entry.snapshot.requirementArchive.branch || '-'}
                          </span>
                          <span>
                            包含大任务 {entry.snapshot.requirementArchive.bigTasks.length} 个 /
                            小任务 {entry.snapshot.requirementArchive.subtasks.length} 个
                          </span>
                          {entry.snapshot.requirementArchive.worktreePath ? (
                            <span className="break-all font-mono">
                              {entry.snapshot.requirementArchive.worktreePath}
                            </span>
                          ) : null}
                          <span>
                            磁盘状态：
                            {entry.snapshot.requirementArchive.diskRemoved
                              ? '已安全拆卸（重开将自动重建工作区与子仓）'
                              : '本地目录保留（重开将立即恢复显示）'}
                          </span>
                        </div>
                      ) : null}
                      {entry.snapshot.subtask ? (
                        <div className="flex flex-col gap-1">
                          <span>
                            原引擎：{entry.snapshot.subtask.engine.agent} ·{' '}
                            {entry.snapshot.subtask.engine.model} (
                            {entry.snapshot.subtask.engine.effort})
                          </span>
                          <span>保留执行历史：{entry.snapshot.subtask.runs.length} 条</span>
                          {entry.snapshot.subtask.notes ? (
                            <p className="whitespace-pre-wrap text-foreground">
                              {entry.snapshot.subtask.notes}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      {entry.snapshot.bigTask ? (
                        <div className="flex flex-col gap-1">
                          <span>包含子任务快照：{entry.snapshot.subtasks?.length ?? 0} 个</span>
                          <span>置顶定论：{entry.snapshot.bigTask.pinnedFacts.length} 条</span>
                        </div>
                      ) : null}
                      {entry.snapshot.stagingCard ? (
                        <p className="whitespace-pre-wrap text-foreground">
                          {entry.snapshot.stagingCard.body}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
