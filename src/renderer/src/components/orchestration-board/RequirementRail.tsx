import { Archive, Clock, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/class-names'
import type {
  RequirementItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

type RequirementRailProps = {
  width?: number
  requirements: readonly RequirementItem[]
  subtasks: readonly SubtaskItem[]
  activeRequirementId: string | null
  onSelectRequirement: (requirementId: string) => void
  onCreateRequirement: (input: { name?: string; rawContext?: string }) => Promise<void>
  onRenameRequirement: (requirementId: string, name: string) => Promise<void>
  onManageRequirement?: (requirement: RequirementItem) => void
}

/** Clean monochrome requirement switcher rail with zero useless decorative icons. */
export function RequirementRail({
  width = 184,
  requirements,
  subtasks,
  activeRequirementId,
  onSelectRequirement,
  onCreateRequirement,
  onRenameRequirement,
  onManageRequirement
}: RequirementRailProps): React.JSX.Element {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [rawContext, setRawContext] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [mountTime] = useState(() => Date.now())
  const dormantCount = requirements.filter(
    (req) => mountTime - req.lastActiveAt > SEVEN_DAYS_MS
  ).length

  const handleCreate = async () => {
    setSubmitting(true)
    try {
      await onCreateRequirement({ name, rawContext })
      setName('')
      setRawContext('')
      setCreating(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <aside className="flex shrink-0 flex-col border-r border-border bg-muted/20" style={{ width }}>
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          需求工作区
        </span>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          onClick={() => setCreating((prev) => !prev)}
        >
          <Plus className="size-3" />
          新建
        </Button>
      </div>
      {requirements.length > 5 && dormantCount > 0 ? (
        <div className="border-b border-border/60 bg-muted/30 px-3 py-1 text-3xs text-muted-foreground">
          在线 {requirements.length} 个工作区，含 {dormantCount} 个休眠项可归档释放
        </div>
      ) : null}

      {creating ? (
        <div className="flex flex-col gap-2 border-b border-border bg-card p-2.5">
          <Input
            value={name}
            placeholder="需求短名（可留空自动生成）"
            density="compact"
            onChange={(event) => setName(event.target.value)}
          />
          <Textarea
            value={rawContext}
            rows={3}
            placeholder="粘贴 PRD 链接或几句话，AI 将自动填充简明需求名与首期任务..."
            onChange={(event) => setRawContext(event.target.value)}
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="ghost" size="xs" onClick={() => setCreating(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={submitting}
              onClick={() => void handleCreate()}
            >
              创建
            </Button>
          </div>
        </div>
      ) : null}

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
        {requirements.length === 0 ? (
          <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
            暂无需求，点击右上角「新建」或打开任意 Worktree 自动同步
          </p>
        ) : (
          requirements.map((req) => {
            const reqTasks = subtasks.filter((sub) => sub.requirementId === req.id)
            const attentionCount = reqTasks.filter(
              (sub) => sub.status === 'awaiting_reply' || sub.status === 'blocked'
            ).length
            const runningCount = reqTasks.filter((sub) => sub.status === 'running').length
            const dormant = mountTime - req.lastActiveAt > SEVEN_DAYS_MS
            const active = req.id === activeRequirementId
            const isEditing = editingId === req.id

            return (
              <div
                key={req.id}
                data-current={active ? 'true' : undefined}
                title={
                  req.repoName && req.repoName !== req.name
                    ? `${req.repoName} / ${req.name}`
                    : req.name
                }
                onContextMenu={
                  onManageRequirement
                    ? (event) => {
                        event.preventDefault()
                        onManageRequirement(req)
                      }
                    : undefined
                }
                className={cn(
                  'group flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent',
                  active && 'bg-accent text-accent-foreground'
                )}
              >
                <div className="flex items-start gap-1.5">
                  {isEditing ? (
                    <Input
                      value={editDraft}
                      autoFocus
                      surface="inline"
                      className="min-w-0 flex-1"
                      onChange={(event) => setEditDraft(event.target.value)}
                      onBlur={() => {
                        setEditingId(null)
                        if (editDraft.trim() && editDraft.trim() !== req.name) {
                          void onRenameRequirement(req.id, editDraft.trim())
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.currentTarget.blur()
                        }
                        if (event.key === 'Escape') {
                          setEditingId(null)
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectRequirement(req.id)}
                      onDoubleClick={() => {
                        setEditingId(req.id)
                        setEditDraft(req.name)
                      }}
                      className="min-w-0 flex-1 break-words text-left text-xs font-medium leading-4 text-foreground"
                    >
                      {req.name}
                    </button>
                  )}
                  {!isEditing ? (
                    <button
                      type="button"
                      aria-label={`重命名 ${req.name}`}
                      className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground group-hover:inline-flex"
                      onClick={(event) => {
                        event.stopPropagation()
                        setEditingId(req.id)
                        setEditDraft(req.name)
                      }}
                    >
                      <Pencil className="size-2.5" />
                    </button>
                  ) : null}
                  {!isEditing && onManageRequirement ? (
                    <button
                      type="button"
                      aria-label={`归档或管理 ${req.name}`}
                      title="归档 / 合并 / 删除工作区"
                      className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground group-hover:inline-flex"
                      onClick={(event) => {
                        event.stopPropagation()
                        onManageRequirement(req)
                      }}
                    >
                      <Archive className="size-2.5" />
                    </button>
                  ) : null}
                  {attentionCount > 0 ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-agent-question" />
                  ) : runningCount > 0 ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-agent-working" />
                  ) : null}
                  <span className="shrink-0 font-mono text-3xs tabular-nums text-muted-foreground">
                    {reqTasks.filter((sub) => sub.status !== 'done').length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectRequirement(req.id)}
                  className="flex items-center gap-1.5 text-left text-3xs text-muted-foreground"
                >
                  <span className="truncate font-mono">
                    {req.repoName && req.repoName !== req.name
                      ? req.repoName
                      : req.branch || '待关联上下文'}
                  </span>
                  {dormant ? <Clock className="ml-auto size-2.5 shrink-0" /> : null}
                </button>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
