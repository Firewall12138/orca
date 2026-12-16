import { ExternalLink, Pencil, Plus, Trash2, Zap } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type {
  BigTaskItem,
  EngineSelection,
  SessionSlot,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { formatBoardTimestamp, formatEngineFullTitle } from './orchestration-board-display'

type BigTaskSlotsSectionProps = {
  bigTask: BigTaskItem
  defaultEngine: EngineSelection
  subtaskById: ReadonlyMap<string, SubtaskItem>
  onChangeSlots: (nextSlots: SessionSlot[]) => Promise<void>
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSlotSession: (bigTask: BigTaskItem, slot: SessionSlot) => void
}

export function BigTaskSlotsSection({
  bigTask,
  defaultEngine,
  subtaskById,
  onChangeSlots,
  onSelectSubtask,
  onOpenSlotSession
}: BigTaskSlotsSectionProps): React.JSX.Element {
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null)
  const [slotLabelDraft, setSlotLabelDraft] = useState('')
  const [addingSlot, setAddingSlot] = useState(false)
  const [newSlotLabel, setNewSlotLabel] = useState('')

  const persistentSlotCount = useMemo(
    () => bigTask.slots.filter((slot) => slot.kind === 'persistent').length,
    [bigTask.slots]
  )

  const handleCommitRenameSlot = async (slotId: string) => {
    const trimmed = slotLabelDraft.trim()
    setEditingSlotId(null)
    if (!trimmed) {
      return
    }
    await onChangeSlots(
      bigTask.slots.map((slot) => (slot.id === slotId ? { ...slot, label: trimmed } : slot))
    )
  }

  const handleAddPersistentSlot = async () => {
    const now = Date.now()
    const nextIndex = persistentSlotCount + 1
    const label = newSlotLabel.trim() || `热槽位 #${nextIndex}`
    const nextSlot: SessionSlot = {
      id: `slot-${now.toString(36)}-${nextIndex}`,
      label,
      kind: 'persistent',
      busySubtaskId: null,
      sessionId: null,
      tabId: null,
      engine: defaultEngine,
      lastUsedAt: now
    }
    await onChangeSlots([...bigTask.slots, nextSlot])
    setNewSlotLabel('')
    setAddingSlot(false)
    toast.success(`已新增常驻热槽位「${label}」`)
  }

  const handleRemoveSlot = async (slot: SessionSlot) => {
    if (slot.busySubtaskId) {
      toast.error('该槽位正在执行任务，无法移除')
      return
    }
    if (slot.kind === 'persistent' && persistentSlotCount <= 1) {
      toast.error('至少需要保留 1 个常驻热槽位')
      return
    }
    await onChangeSlots(bigTask.slots.filter((item) => item.id !== slot.id))
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          热槽位池 ({bigTask.slots.length})
        </h3>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => setAddingSlot((prev) => !prev)}
        >
          <Plus className="size-3" />
          新增常驻槽位
        </Button>
      </div>

      {addingSlot ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/20 p-2">
          <Input
            value={newSlotLabel}
            autoFocus
            density="compact"
            placeholder={`输入槽位名（默认：热槽位 #${persistentSlotCount + 1}）`}
            className="max-w-xs"
            onChange={(event) => setNewSlotLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleAddPersistentSlot()
              }
              if (event.key === 'Escape') {
                setAddingSlot(false)
              }
            }}
          />
          <Button type="button" size="xs" onClick={() => void handleAddPersistentSlot()}>
            创建
          </Button>
          <Button type="button" variant="ghost" size="xs" onClick={() => setAddingSlot(false)}>
            取消
          </Button>
        </div>
      ) : null}

      <div className="grid gap-2 md:grid-cols-2">
        {bigTask.slots.map((slot) => {
          const busySub = slot.busySubtaskId ? subtaskById.get(slot.busySubtaskId) : undefined
          const hasSession = Boolean(slot.sessionId || slot.tabId || busySub)
          const isEditingSlot = editingSlotId === slot.id
          return (
            <div
              key={slot.id}
              className="flex flex-col gap-2 rounded-lg border border-border/80 bg-background/80 p-3"
            >
              <div className="flex items-center gap-1.5">
                {slot.kind === 'temporary' ? (
                  <Zap className="size-3.5 shrink-0 text-agent-question" />
                ) : (
                  <span
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      slot.busySubtaskId ? 'bg-agent-working' : 'bg-muted-foreground/45'
                    )}
                  />
                )}
                {isEditingSlot ? (
                  <Input
                    value={slotLabelDraft}
                    autoFocus
                    surface="inline"
                    className="min-w-0 flex-1"
                    onChange={(event) => setSlotLabelDraft(event.target.value)}
                    onBlur={() => void handleCommitRenameSlot(slot.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur()
                      }
                      if (event.key === 'Escape') {
                        setEditingSlotId(null)
                      }
                    }}
                  />
                ) : (
                  <span className="min-w-0 flex-1 break-words text-xs font-semibold text-foreground">
                    {slot.label}
                  </span>
                )}
                <Badge variant="compactSubtle">
                  {slot.kind === 'temporary' ? '临时并行' : '常驻热槽'}
                </Badge>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={`重命名槽位 ${slot.label}`}
                  onClick={() => {
                    setEditingSlotId(slot.id)
                    setSlotLabelDraft(slot.label)
                  }}
                >
                  <Pencil className="size-3" />
                </Button>
                {!slot.busySubtaskId && (slot.kind === 'temporary' || persistentSlotCount > 1) ? (
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={`移除槽位 ${slot.label}`}
                    onClick={() => void handleRemoveSlot(slot)}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                ) : null}
              </div>

              <div className="flex flex-col gap-1 text-2xs text-muted-foreground">
                <span className="break-all font-mono">{formatEngineFullTitle(slot.engine)}</span>
                {busySub ? (
                  <button
                    type="button"
                    className="text-left text-xs text-foreground hover:underline"
                    onClick={() => onSelectSubtask(busySub)}
                  >
                    正在执行 #{busySub.seq} {busySub.title}
                  </button>
                ) : (
                  <span>
                    当前空闲{slot.sessionId ? ' · 已保留热会话上下文' : ' · 尚未启动会话'}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between pt-0.5 text-3xs text-muted-foreground">
                <span className="font-mono">最近使用 {formatBoardTimestamp(slot.lastUsedAt)}</span>
                {hasSession ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onOpenSlotSession(bigTask, slot)}
                  >
                    <ExternalLink className="size-3" />
                    打开对话
                  </Button>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
