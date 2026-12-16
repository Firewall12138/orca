import { Check, Clock, ExternalLink, MessageSquareReply, Play, Send, Zap } from 'lucide-react'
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
import { cn } from '@/lib/class-names'
import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  EngineSelection,
  ExternalWaitItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { EngineTriplePicker } from './EngineTriplePicker'
import { SubtaskInspectorMetaSections } from './SubtaskInspectorMetaSections'
import { formatBoardTimestamp, statusDotClass, statusLabel } from './orchestration-board-display'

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
  onStartSubtask?: (subtask: SubtaskItem, extraNote?: string) => Promise<void>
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
  onStartSubtask,
  onComplete,
  onRequestUrgent,
  onBindExternalWait,
  onReplyFeishu
}: Omit<SubtaskInspectorDialogProps, 'subtask'> & { subtask: SubtaskItem }): React.JSX.Element {
  const [title, setTitle] = useState(() => subtask.title)
  const [notes, setNotes] = useState(() => subtask.notes)
  const [engine, setEngine] = useState<EngineSelection>(() => subtask.engine)
  const [handoffNote, setHandoffNote] = useState('')
  const [feishuReplyOpen, setFeishuReplyOpen] = useState(false)
  const [feishuReplyText, setFeishuReplyText] = useState(
    () => subtask.replyDraft?.trim() || `#${subtask.seq} ${subtask.title} `
  )
  const [sendingFeishu, setSendingFeishu] = useState(false)
  const [saving, setSaving] = useState(false)

  const crossAgentChange = engine.agent !== subtask.engine.agent && subtask.status !== 'waiting'

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(subtask.id, { title, notes, engine, handoffNote })
      onClose()
    } catch {
      toast.error('任务保存失败，已保留编辑内容')
    }
    setSaving(false)
  }

  const handleSendFeishuReply = async () => {
    const text = feishuReplyText.trim()
    if (!text || !onReplyFeishu || sendingFeishu) {
      return
    }
    setSendingFeishu(true)
    try {
      await onReplyFeishu(subtask, text)
      setFeishuReplyOpen(false)
    } catch {
      toast.error('回执未确认送达，已保留草稿')
    }
    setSendingFeishu(false)
  }

  return (
    <Dialog open={Boolean(subtask)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[86vh] w-[min(92vw,720px)] max-w-[min(92vw,720px)] flex-col sm:max-w-[min(92vw,720px)]">
        <DialogHeader>
          <DialogTitle>
            <span className="flex flex-wrap items-center gap-2 pr-7">
              <span className="font-mono text-xs text-muted-foreground">#{subtask.seq}</span>
              <span>任务详情</span>
              <Badge variant="compactOutline">
                <span className={cn('size-1.5 rounded-full', statusDotClass(subtask.status))} />
                {statusLabel(subtask.status)}
              </Badge>
              {subtask.ephemeral ? <Badge variant="compactSubtle">临时问答</Badge> : null}
              <Badge variant="compactMuted" className="ml-auto">
                {bigTaskTitle}
              </Badge>
            </span>
          </DialogTitle>
          <DialogDescription>
            创建 {formatBoardTimestamp(subtask.createdAt)} · 更新{' '}
            {formatBoardTimestamp(subtask.updatedAt)}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto pr-1">
          <div className="flex flex-col gap-1.5">
            <Label variant="settings">任务标题</Label>
            <Textarea
              value={title}
              rows={1}
              className="min-h-[38px] resize-y"
              onChange={(event) => setTitle(event.target.value.replace(/\r?\n/g, ' '))}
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
              rows={6}
              className="min-h-[120px] resize-y"
              placeholder="记录排查线索、约束或验收要点..."
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          {subtask.question ? (
            <div className="flex flex-col gap-1 rounded-md border border-question-card-border bg-muted/30 p-2.5">
              <span className="text-2xs font-medium text-agent-question-text">待你确认的问题</span>
              <p className="text-xs text-foreground">{subtask.question.prompt}</p>
              {subtask.question.options && subtask.question.options.length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {subtask.question.options.map((option) => (
                    <Button
                      key={option}
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        const decisionLine = `已确认方案：${option}`
                        if (onStartSubtask) {
                          void onStartSubtask(subtask, decisionLine).then(onClose)
                          return
                        }
                        setNotes((prev) =>
                          prev.trim() ? `${prev.trim()}\n${decisionLine}` : decisionLine
                        )
                      }}
                    >
                      {option}
                    </Button>
                  ))}
                </div>
              ) : null}
              {subtask.question.dryRunPreview ? (
                <pre className="mt-1 overflow-x-auto rounded bg-background p-2 font-mono text-3xs text-muted-foreground">
                  {subtask.question.dryRunPreview}
                </pre>
              ) : null}
            </div>
          ) : null}

          <SubtaskInspectorMetaSections subtask={subtask} onOpenSession={onOpenSession} />
          {feishuReplyOpen && subtask.feishuOrigin && onReplyFeishu ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/25 p-2.5">
              <Label variant="settings">回复到飞书原话题</Label>
              <Textarea
                value={feishuReplyText}
                rows={3}
                className="resize-y"
                placeholder="输入要回复到飞书原话题的内容..."
                onChange={(event) => setFeishuReplyText(event.target.value)}
              />
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  onClick={() => setFeishuReplyOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  disabled={!feishuReplyText.trim() || sendingFeishu}
                  onClick={() => void handleSendFeishuReply()}
                >
                  <Send className="size-3" />
                  {sendingFeishu ? '发送中...' : '发送回执'}
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter variant="bar" className="sm:justify-between">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onOpenSession(subtask)}
              >
                <ExternalLink className="size-3" />
                打开对话
              </Button>
              {subtask.status !== 'running' &&
              subtask.status !== 'done' &&
              !subtask.blockedBySubtaskId &&
              !subtask.externalWaitId &&
              !(subtask.status === 'reviewing' && subtask.pendingInstructions?.length) &&
              onStartSubtask ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => void onStartSubtask(subtask).then(onClose)}
                >
                  <Play className="size-3" />
                  启动执行
                </Button>
              ) : subtask.status !== 'done' ? (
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
              {subtask.feishuOrigin && onReplyFeishu ? (
                <Button
                  type="button"
                  variant={feishuReplyOpen ? 'secondary' : 'outline'}
                  size="xs"
                  onClick={() => setFeishuReplyOpen((prev) => !prev)}
                >
                  <MessageSquareReply className="size-3" />
                  回飞书话题
                </Button>
              ) : null}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {subtask.status !== 'done' &&
              (!subtask.pendingInstructions?.length || subtask.status === 'reviewing') ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    void onComplete(subtask.id).then(onClose)
                  }}
                >
                  <Check className="size-3" />
                  {subtask.pendingInstructions?.length ? '确认本轮并接力' : '确认完成'}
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
