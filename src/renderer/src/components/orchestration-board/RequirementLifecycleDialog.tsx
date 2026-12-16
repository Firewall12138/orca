import { AlertTriangle, Archive, GitMerge, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type {
  RequirementItem,
  RequirementLifecyclePreflight,
  RequirementWorkspaceKind
} from '../../../../shared/orchestration-board/orchestration-board-types'

const KIND_LABELS: Record<RequirementWorkspaceKind, string> = {
  sdd_ws: 'sdd-ws 双层工作区',
  git_worktree: 'Git Worktree',
  main_repo: '主基座仓（禁删磁盘）',
  missing: '本地目录已移除',
  unbound: '未绑定磁盘路径'
}

type RequirementLifecycleDialogProps = {
  requirement: RequirementItem | null
  allRequirements: readonly RequirementItem[]
  onClose: () => void
  onArchiveOrDelete: (input: {
    requirementId: string
    mode: 'hide_only' | 'archive_teardown' | 'delete_teardown'
    summary?: string
    closeMemory?: boolean
    deleteLocalBranch?: boolean
  }) => Promise<boolean>
  onMerge: (input: {
    sourceRequirementId: string
    targetRequirementId: string
    teardownSource?: boolean
  }) => Promise<boolean>
}

export function RequirementLifecycleDialog({
  requirement,
  allRequirements,
  onClose,
  onArchiveOrDelete,
  onMerge
}: RequirementLifecycleDialogProps): React.JSX.Element {
  const [tab, setTab] = useState<'archive' | 'merge' | 'delete'>('archive')
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [preflight, setPreflight] = useState<RequirementLifecyclePreflight | null>(null)
  const [teardownDisk, setTeardownDisk] = useState(true)
  const [closeMemory, setCloseMemory] = useState(true)
  const [deleteLocalBranch, setDeleteLocalBranch] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [summary, setSummary] = useState('')
  const [targetReqId, setTargetReqId] = useState('')

  const mergeTargets = allRequirements.filter((item) => item.id !== requirement?.id)
  const defaultMergeTargetId = mergeTargets[0]?.id ?? ''
  const requirementId = requirement?.id ?? null

  useEffect(() => {
    if (!requirementId) {
      return
    }
    setTab('archive')
    setSummary('')
    setDeleteLocalBranch(false)
    setConfirmDelete(false)
    setTargetReqId(defaultMergeTargetId)
    let cancelled = false
    setLoading(true)
    void window.api.orchestrationBoard
      .inspectRequirementLifecycle(requirementId)
      .then((res) => {
        if (cancelled) {
          return
        }
        setPreflight(res)
        setTeardownDisk(false)
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [defaultMergeTargetId, requirementId])

  const hasBlockers = (preflight?.blockers.length ?? 0) > 0
  const canTeardownNow = Boolean(preflight?.canRemoveDisk && !hasBlockers)

  const handleSubmit = async () => {
    if (!requirement) {
      return
    }
    setSubmitting(true)
    try {
      let ok = false
      if (tab === 'merge') {
        if (!targetReqId) {
          return
        }
        ok = await onMerge({
          sourceRequirementId: requirement.id,
          targetRequirementId: targetReqId,
          teardownSource: canTeardownNow && teardownDisk
        })
      } else if (tab === 'delete') {
        ok = await onArchiveOrDelete({
          requirementId: requirement.id,
          mode: preflight?.canRemoveDisk ? 'delete_teardown' : 'hide_only',
          summary: summary.trim() || undefined,
          closeMemory,
          deleteLocalBranch
        })
      } else {
        ok = await onArchiveOrDelete({
          requirementId: requirement.id,
          mode: canTeardownNow && teardownDisk ? 'archive_teardown' : 'hide_only',
          summary: summary.trim() || undefined,
          closeMemory
        })
      }
      if (ok) {
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={Boolean(requirement)} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>管理需求工作区 · {requirement?.name ?? ''}</DialogTitle>
          <DialogDescription>
            归档会保留完整看板快照与 Git 分支，可随时在「归档与回收站」一键重开工作区。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在执行工作区安全预检...
          </div>
        ) : preflight ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-muted/25 p-3 text-2xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="compactMuted">{KIND_LABELS[preflight.workspaceKind]}</Badge>
                {preflight.branch ? (
                  <Badge variant="compactOutline">{preflight.branch}</Badge>
                ) : null}
                {preflight.sddRepoCount > 0 ? (
                  <Badge variant="compactOutline">子仓 {preflight.sddRepoCount} 个</Badge>
                ) : null}
              </div>
              {preflight.worktreePath ? (
                <span className="break-all font-mono text-muted-foreground">
                  {preflight.worktreePath}
                </span>
              ) : null}
            </div>

            {preflight.blockers.length > 0 ? (
              <div className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-2xs text-destructive">
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  安全门禁阻断磁盘拆卸（可先选择「仅看板隐藏」或提交推送后再拆）：
                </div>
                {preflight.blockers.map((line, idx) => (
                  <span key={idx} className="break-words pl-5">
                    {line}
                  </span>
                ))}
              </div>
            ) : null}

            {preflight.warnings.length > 0 ? (
              <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2.5 text-2xs text-muted-foreground">
                {preflight.warnings.map((line, idx) => (
                  <span key={idx}>{line}</span>
                ))}
              </div>
            ) : null}

            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
              <TabsList className="w-full">
                <TabsTrigger value="archive" className="flex-1">
                  <Archive className="mr-1 size-3" />
                  归档结项
                </TabsTrigger>
                <TabsTrigger value="merge" className="flex-1" disabled={mergeTargets.length === 0}>
                  <GitMerge className="mr-1 size-3" />
                  合并至其他需求
                </TabsTrigger>
                <TabsTrigger value="delete" className="flex-1">
                  <Trash2 className="mr-1 size-3" />
                  彻底删除
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {tab === 'archive' ? (
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                  <div className="flex flex-col gap-0.5">
                    <Label variant="settings">安全拆卸本地工作区目录（保留 Git 分支）</Label>
                    <span className="text-3xs text-muted-foreground">
                      {canTeardownNow
                        ? '释放磁盘与 Orca 侧边栏占用，重开时自动还原全部子仓与分支。'
                        : '当前仅支持看板归档隐藏，本地目录将完整保留。'}
                    </span>
                  </div>
                  <Switch
                    checked={canTeardownNow && teardownDisk}
                    disabled={!canTeardownNow}
                    onCheckedChange={setTeardownDisk}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                  <Label variant="settings">
                    同步归档 L2 分支工作记忆（移入 archive/worktrees/）
                  </Label>
                  <Switch checked={closeMemory} onCheckedChange={setCloseMemory} />
                </div>
                <Input
                  value={summary}
                  density="compact"
                  placeholder="可选：填写一句话结项结论（记录到归档快照与 L2）"
                  onChange={(event) => setSummary(event.target.value)}
                />
              </div>
            ) : null}

            {tab === 'merge' ? (
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <Label variant="settings">目标需求工作区</Label>
                  <Select value={targetReqId} onValueChange={setTargetReqId}>
                    <SelectTrigger size="sm" density="compact" className="w-full">
                      <SelectValue placeholder="选择要合入的目标需求" />
                    </SelectTrigger>
                    <SelectContent>
                      {mergeTargets.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-2xs text-muted-foreground">
                  将自动迁移源需求下所有大/小任务、待办卡、`.sdd-workspace/` 未入库报告与 `sdd-ws`
                  子仓清单至目标工作区。
                </p>
                <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                  <Label variant="settings">合并完成后安全拆卸源工作区目录</Label>
                  <Switch
                    checked={canTeardownNow && teardownDisk}
                    disabled={!canTeardownNow}
                    onCheckedChange={setTeardownDisk}
                  />
                </div>
              </div>
            ) : null}

            {tab === 'delete' ? (
              <div className="flex flex-col gap-2.5">
                <p className="text-2xs text-destructive">
                  彻底删除将移除该需求记录（不进入归档回收站），若工作区满足安全门禁将同步卸载目录。
                </p>
                {preflight.canDeleteLocalBranch ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                    <Label variant="settings">同时删除本地分支（不删远端，不动 main/master）</Label>
                    <Switch checked={deleteLocalBranch} onCheckedChange={setDeleteLocalBranch} />
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2">
                  <Label variant="settings">确认彻底删除「{requirement?.name}」</Label>
                  <Switch checked={confirmDelete} onCheckedChange={setConfirmDelete} />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            variant={tab === 'delete' ? 'destructive' : 'default'}
            disabled={
              loading ||
              submitting ||
              (tab === 'merge' && !targetReqId) ||
              (tab === 'delete' && (!confirmDelete || (preflight?.canRemoveDisk && hasBlockers)))
            }
            onClick={() => void handleSubmit()}
          >
            {submitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {tab === 'archive'
              ? canTeardownNow && teardownDisk
                ? '归档并拆卸目录'
                : '仅从看板归档隐藏'
              : tab === 'merge'
                ? '确认合并工作区'
                : '确认彻底删除'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
