import { Check, Clock, Copy, ExternalLink, MessageSquareReply, Zap } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { Textarea } from '@/components/ui/textarea'
import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  EngineSelection,
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { EngineTriplePicker } from './EngineTriplePicker'

type SubtaskInspectorDialogProps = {
  subtask: SubtaskItem | null
  bigTaskTitle: string
  externalWait?: ExternalWaitItem
  catalog: readonly AgentCatalogItem[]
  agentPreferences?: AgentVisibilityPreferences
  onClose: () => void
  onSave: (
    subtaskId: string,
    patch: { title?: string; notes?: string; engine?: EngineSelection; handoffNote?: string }
  ) => Promise<void>
  onOpenSession: (subtask: SubtaskItem) => void
  onComplete: (subtaskId: string) => Promise<void>
  onRequestUrgent: (subtask: SubtaskItem) => void
  onBindExternalWait: (subtask: SubtaskItem) => void
  onReplyFeishu?: (subtask: SubtaskItem, text: string) => Promise<void>
}

function SubtaskInspectorDialogBody({
  subtask,
  bigTaskTitle,
  externalWait,
  catalog,
  agentPreferences,
  onClose,
  onSave,
  onOpenSession,
  onComplete,
  onRequestUrgent,
  onBindExternalWait,
  onReplyFeishu
}: Omit<SubtaskInspectorDialogProps, 'subtask'> & { subtask: SubtaskItem }): React.JSX.Element {
  const [title, setTitle] = useState(() => subtask.title)
  const [notes, setNotes] = useState(() => subtask.notes)
  const [engine, setEngine] = useState<EngineSelection>(() => subtask.engine)
  const [handoffNote, setHandoffNote] = useState('')
  const [saving, setSaving] = useState(false)

  const crossAgentChange = engine.agent !== subtask.engine.agent && subtask.status !== 'waiting'
  const replyText =
    subtask.replyDraft?.trim() ||
    `#${subtask.seq} ${title.trim() || subtask.title}${notes.trim() ? `\n结论：${notes.trim().slice(0, 240)}` : ' 已处理完成。'}`

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(subtask.id, { title, notes, engine, handoffNote })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={Boolean(subtask)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2 pr-7">
              <span className="font-mono text-xs text-muted-foreground">#{subtask.seq}</span>
              <span>任务详情</span>
              <Badge variant="compactMuted" className="ml-auto">
                {bigTaskTitle}
              </Badge>
            </span>
          </DialogTitle>
          <DialogDescription>
            修改标题、执行引擎或备注；拖拽卡片即可流转状态或合流任务。
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek flex max-h-[60vh] flex-col gap-3.5 overflow-y-auto pr-1">
          <div className="flex flex-col gap-1.5">
            <Label variant="settings">任务标题</Label>
            <Input
              value={title}
              density="compact"
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label variant="settings">Agent / 模型 / 档位</Label>
            <EngineTriplePicker
              catalog={catalog}
              agentPreferences={agentPreferences}
              value={engine}
              onChange={setEngine}
            />
            {crossAgentChange ? (
              <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-2">
                <p className="text-2xs text-foreground">
                  检测到跨 Agent 切换（{subtask.engine.agent.toUpperCase()} -&gt;{' '}
                  {engine.agent.toUpperCase()}）：将通过当前分支唯一 Basic Memory L2
                  笔记完成记忆交接，原会话保留为只读历史。
                </p>
                <Input
                  value={handoffNote}
                  density="compact"
                  placeholder="可选：补充给接棒 Agent 的交接重点..."
                  onChange={(event) => setHandoffNote(event.target.value)}
                />
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label variant="settings">上下文与备注</Label>
            <Textarea
              value={notes}
              rows={3}
              placeholder="记录排查线索、约束或验收要点..."
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          {subtask.question ? (
            <div className="flex flex-col gap-1 rounded-md border border-question-card-border bg-muted/30 p-2.5">
              <span className="text-2xs font-medium text-agent-question-text">待你确认的问题</span>
              <p className="text-xs text-foreground">{subtask.question.prompt}</p>
              {subtask.question.dryRunPreview ? (
                <pre className="mt-1 overflow-x-auto rounded bg-background p-2 font-mono text-3xs text-muted-foreground">
                  {subtask.question.dryRunPreview}
                </pre>
              ) : null}
            </div>
          ) : null}

          {subtask.diffStat ? (
            <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2.5">
              <span className="text-2xs font-medium text-muted-foreground">代码改动速览</span>
              <pre className="overflow-x-auto font-mono text-3xs text-foreground">
                {subtask.diffStat}
              </pre>
            </div>
          ) : null}

          {subtask.runs.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label variant="settings">执行记录 ({subtask.runs.length})</Label>
              <div className="flex flex-col gap-1">
                {subtask.runs.map((run, idx) => (
                  <div
                    key={run.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5 text-2xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-muted-foreground">Run #{idx + 1}</span>
                      <span className="ml-2 text-foreground">{run.summary}</span>
                    </div>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                      {run.engine.agent} · {run.engine.model || '默认'}
                      {run.engine.effort ? ` (${run.engine.effort})` : ''}
                      {run.engine.contextSize === 'max' ? ' · Max' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter variant="bar" className="sm:justify-between">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onOpenSession(subtask)}
            >
              <ExternalLink className="size-3" />
              打开对话
            </Button>
            {subtask.status !== 'done' ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  onClose()
                  onRequestUrgent(subtask)
                }}
              >
                <Zap className="size-3" />
                加急
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onClose()
                onBindExternalWait(subtask)
              }}
            >
              <Clock className="size-3" />
              {externalWait ? '查看等待' : '等外部'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                void navigator.clipboard.writeText(replyText)
                toast.success('已复制对外回复文案')
              }}
            >
              <Copy className="size-3" />
              复制回复
            </Button>
            {subtask.feishuOrigin && onReplyFeishu ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void onReplyFeishu(subtask, replyText)}
              >
                <MessageSquareReply className="size-3" />
                回飞书话题
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {subtask.status !== 'done' ? (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  void onComplete(subtask.id).then(onClose)
                }}
              >
                <Check className="size-3" />
                确认完成
              </Button>
            ) : null}
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              保存
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SubtaskInspectorDialog(props: SubtaskInspectorDialogProps): React.JSX.Element {
  if (!props.subtask) {
    return <Dialog open={false} />
  }
  return (
    <SubtaskInspectorDialogBody
      key={`${props.subtask.id}:${props.subtask.updatedAt}`}
      {...props}
      subtask={props.subtask}
    />
  )
}
