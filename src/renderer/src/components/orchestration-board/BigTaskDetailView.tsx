import { ArrowLeft, Check, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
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
import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  BigTaskItem,
  BigTaskTopology,
  EngineSelection,
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { BigTaskPinnedFactsSection } from './BigTaskPinnedFactsSection'
import { BigTaskSubtasksSection } from './BigTaskSubtasksSection'
import { EngineTriplePicker } from './EngineTriplePicker'
import type { BigTaskDetailsPatch } from './orchestration-board-bigtask-actions'
import {
  BIG_TASK_TOPOLOGY_OPTIONS,
  countSubtasksByColumn,
  formatBoardTimestamp
} from './orchestration-board-display'

type BigTaskDetailViewProps = {
  requirementName: string
  bigTask: BigTaskItem
  subtasks: readonly SubtaskItem[]
  externalWaitsBySubtaskId: ReadonlyMap<string, ExternalWaitItem>
  catalog: readonly AgentCatalogItem[]
  agentPreferences?: AgentVisibilityPreferences
  onBack: () => void
  onUpdateBigTask: (bigTaskId: string, patch: BigTaskDetailsPatch) => Promise<void>
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
}

function BigTaskDetailBody({
  requirementName,
  bigTask,
  subtasks,
  externalWaitsBySubtaskId,
  catalog,
  agentPreferences,
  onBack,
  onUpdateBigTask,
  onQuickAddSubtask,
  onSelectSubtask,
  onOpenSession
}: BigTaskDetailViewProps): React.JSX.Element {
  const [title, setTitle] = useState(() => bigTask.title)
  const [topology, setTopology] = useState<BigTaskTopology>(() => bigTask.topology)
  const [defaultEngine, setDefaultEngine] = useState<EngineSelection>(() => bigTask.defaultEngine)
  const [savingMeta, setSavingMeta] = useState(false)

  const counts = useMemo(() => countSubtasksByColumn(subtasks), [subtasks])

  const metaDirty =
    title.trim() !== bigTask.title ||
    topology !== bigTask.topology ||
    defaultEngine.agent !== bigTask.defaultEngine.agent ||
    defaultEngine.model !== bigTask.defaultEngine.model ||
    defaultEngine.effort !== bigTask.defaultEngine.effort ||
    (defaultEngine.contextSize ?? '') !== (bigTask.defaultEngine.contextSize ?? '')

  const handleSaveMeta = async () => {
    if (!title.trim()) {
      toast.error('大任务标题不能为空')
      return
    }
    setSavingMeta(true)
    try {
      await onUpdateBigTask(bigTask.id, {
        title: title.trim(),
        topology,
        defaultEngine
      })
      toast.success('已保存大任务配置')
    } finally {
      setSavingMeta(false)
    }
  }

  return (
    <div
      data-big-task-detail-view={bigTask.id}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card/80 px-4 py-2">
        <Button type="button" variant="ghost-muted" size="xs" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          返回看板
        </Button>
        <div className="h-3.5 w-px bg-border" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
          <span className="shrink-0 text-muted-foreground">{requirementName}</span>
          <span className="text-muted-foreground/60">/</span>
          <span className="truncate font-semibold text-foreground">{bigTask.title}</span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => onQuickAddSubtask(bigTask)}
        >
          <Plus className="size-3.5" />
          新增小任务
        </Button>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-sm font-semibold text-foreground">大任务概览与默认执行配置</h2>
                <p className="font-mono text-3xs text-muted-foreground">
                  创建 {formatBoardTimestamp(bigTask.createdAt)} · 更新{' '}
                  {formatBoardTimestamp(bigTask.updatedAt)} · 共 {counts.total} 项小任务
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge variant="compactMuted">定论 {bigTask.pinnedFacts.length}</Badge>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  disabled={!metaDirty || savingMeta}
                  onClick={() => void handleSaveMeta()}
                >
                  <Check className="size-3" />
                  保存配置
                </Button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_200px]">
              <div className="flex flex-col gap-1.5">
                <Label variant="settings">大任务标题</Label>
                <Input
                  value={title}
                  density="compact"
                  placeholder="输入大任务完整标题"
                  onChange={(event) => setTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && metaDirty) {
                      void handleSaveMeta()
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label variant="settings">调度拓扑</Label>
                <Select
                  value={topology}
                  onValueChange={(next) => setTopology(next as BigTaskTopology)}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BIG_TASK_TOPOLOGY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label variant="settings">默认 Agent / 模型 / 档位</Label>
              <EngineTriplePicker
                catalog={catalog}
                agentPreferences={agentPreferences}
                value={defaultEngine}
                onChange={setDefaultEngine}
              />
            </div>
          </section>

          <BigTaskPinnedFactsSection
            pinnedFacts={bigTask.pinnedFacts}
            onChangeFacts={(pinnedFacts) => onUpdateBigTask(bigTask.id, { pinnedFacts })}
          />

          <BigTaskSubtasksSection
            subtasks={subtasks}
            counts={counts}
            externalWaitsBySubtaskId={externalWaitsBySubtaskId}
            onSelectSubtask={onSelectSubtask}
            onOpenSession={onOpenSession}
          />
        </div>
      </div>
    </div>
  )
}

export function BigTaskDetailView(props: BigTaskDetailViewProps): React.JSX.Element {
  return <BigTaskDetailBody key={`${props.bigTask.id}:${props.bigTask.updatedAt}`} {...props} />
}
