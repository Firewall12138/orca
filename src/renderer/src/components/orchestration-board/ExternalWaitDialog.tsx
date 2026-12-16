import { Play, Plus, RefreshCw, Terminal, Trash2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type {
  ExternalWaitDeliveryStatus,
  ExternalWaitItem,
  ProbeScriptItem,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'

const EMPTY_SUBTASKS: readonly SubtaskItem[] = []

const REMOVE_STATUS_CHOICES: { value: SubtaskStatus | 'keep'; label: string }[] = [
  { value: 'keep', label: '保持原状' },
  { value: 'waiting', label: '等待中' },
  { value: 'running', label: '进行中' },
  { value: 'awaiting_reply', label: '需我介入' },
  { value: 'reviewing', label: '待验收' },
  { value: 'done', label: '已完成' }
]

const SUBTASK_STATUS_TEXT: Record<SubtaskStatus, string> = {
  waiting: '等待中',
  running: '进行中',
  awaiting_reply: '需我介入',
  blocked: '需我介入',
  reviewing: '待验收',
  done: '已完成'
}

const DELIVERY_STATUS_TEXT: Record<ExternalWaitDeliveryStatus, string> = {
  pending: '待终态接棒',
  sent: '已唤醒会话',
  queued: '已自动排队',
  skipped_attention: '会话待人工确认',
  session_closed: '原会话已关闭',
  no_session: '未绑定会话',
  failed: '投递失败'
}

const formatCheckedTime = (ts: number | null): string =>
  ts
    ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '待首次探测'

type ExternalWaitDialogProps = {
  open: boolean
  waits: readonly ExternalWaitItem[]
  scripts: readonly ProbeScriptItem[]
  subtasks?: readonly SubtaskItem[]
  bindingSubtask: SubtaskItem | null
  onClose: () => void
  onBindWait: (input: {
    subtask: SubtaskItem
    title: string
    scriptId: string | null
    customCommand: string | null
    wakePrompt?: string | null
    intervalSec?: number
  }) => Promise<void>
  onRunProbe: (waitId: string) => Promise<void>
  onWakeWait: (waitId: string) => Promise<void>
  onRemoveWait?: (waitId: string, nextStatus: SubtaskStatus | 'keep') => Promise<void>
  onAddScript: (script: Omit<ProbeScriptItem, 'id'>) => Promise<void>
}

export function ExternalWaitDialog({
  open,
  waits,
  scripts,
  subtasks = EMPTY_SUBTASKS,
  bindingSubtask,
  onClose,
  onBindWait,
  onRunProbe,
  onWakeWait,
  onRemoveWait,
  onAddScript
}: ExternalWaitDialogProps): React.JSX.Element {
  const [waitTitle, setWaitTitle] = useState('')
  const [selectedScriptId, setSelectedScriptId] = useState<string>(scripts[0]?.id ?? 'custom')
  const [customCommand, setCustomCommand] = useState('')
  const [wakePrompt, setWakePrompt] = useState('')
  const [intervalSec, setIntervalSec] = useState('30')
  const [scriptName, setScriptName] = useState('')
  const [scriptCmd, setScriptCmd] = useState('')
  const [scriptPattern, setScriptPattern] = useState('READY|OK|SUCCESS')
  const [runningId, setRunningId] = useState<string | null>(null)
  const [removingWaitId, setRemovingWaitId] = useState<string | null>(null)
  const [submittingRemoveId, setSubmittingRemoveId] = useState<string | null>(null)

  const handleBind = async () => {
    if (!bindingSubtask) {
      return
    }
    const parsedInterval = Number.parseInt(intervalSec, 10)
    await onBindWait({
      subtask: bindingSubtask,
      title: waitTitle.trim() || `等待外部依赖 (#${bindingSubtask.seq})`,
      scriptId: selectedScriptId === 'custom' ? null : selectedScriptId,
      customCommand: selectedScriptId === 'custom' ? customCommand.trim() : null,
      wakePrompt: wakePrompt.trim() || null,
      intervalSec: Number.isFinite(parsedInterval) && parsedInterval >= 10 ? parsedInterval : 30
    })
    setWaitTitle('')
    setCustomCommand('')
    setWakePrompt('')
  }

  const handleAddScript = async () => {
    if (!scriptName.trim() || !scriptCmd.trim()) {
      return
    }
    await onAddScript({
      name: scriptName.trim(),
      description: '用户沉淀的 0-Token 常规检测脚本',
      command: scriptCmd.trim(),
      readyPattern: scriptPattern.trim() || 'READY|OK',
      category: 'custom'
    })
    setScriptName('')
    setScriptCmd('')
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="w-[min(92vw,720px)] max-w-[min(92vw,720px)] sm:max-w-[min(92vw,720px)]">
        <DialogHeader>
          <DialogTitle>等外部与 0-Token 脚本探针库</DialogTitle>
          <DialogDescription>
            后台 0-Token 定时轮询外部状态；到达终态后按对话状态自动发送唤醒或加入原生排队接棒。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="waits">
          <TabsList>
            <TabsTrigger value="waits">外部等待 ({waits.length})</TabsTrigger>
            <TabsTrigger value="scripts">可复用脚本库 ({scripts.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="waits" className="mt-3">
            <div className="flex flex-col gap-3">
              {bindingSubtask ? (
                <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3">
                  <span className="text-xs font-medium text-foreground">
                    为 #{bindingSubtask.seq} {bindingSubtask.title} 绑定外部等待
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={waitTitle}
                      placeholder="等待项说明，如：PPE 泳道部署完成"
                      density="compact"
                      onChange={(event) => setWaitTitle(event.target.value)}
                    />
                    <Select value={selectedScriptId} onValueChange={setSelectedScriptId}>
                      <SelectTrigger size="sm" density="compact" className="w-full">
                        <SelectValue placeholder="选择探针脚本" />
                      </SelectTrigger>
                      <SelectContent>
                        {scripts.map((script) => (
                          <SelectItem key={script.id} value={script.id}>
                            {script.name}
                          </SelectItem>
                        ))}
                        <SelectItem value="custom">自定义 Shell 命令</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {selectedScriptId === 'custom' ? (
                    <Input
                      value={customCommand}
                      variant="code"
                      density="compact"
                      placeholder="输入 0-Token 检测命令（退出码 0 且匹配就绪正则即唤醒）"
                      onChange={(event) => setCustomCommand(event.target.value)}
                    />
                  ) : null}
                  <div className="grid grid-cols-[1fr_110px] gap-2">
                    <Input
                      value={wakePrompt}
                      density="compact"
                      placeholder="终态接棒指令（可选），如：流水线就绪后开始联调验证"
                      onChange={(event) => setWakePrompt(event.target.value)}
                    />
                    <Input
                      value={intervalSec}
                      type="number"
                      min={10}
                      density="compact"
                      placeholder="间隔(秒)"
                      onChange={(event) => setIntervalSec(event.target.value)}
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button type="button" size="xs" onClick={() => void handleBind()}>
                      绑定并开始监测
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="scrollbar-sleek flex max-h-[42vh] flex-col gap-2 overflow-y-auto pr-1">
                {waits.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    暂无绑定中的外部等待项；可在任意任务详情中点击「绑定等外部」添加。
                  </p>
                ) : (
                  waits.map((wait) => {
                    const linkedSubtask = subtasks.find((sub) => sub.id === wait.subtaskId)
                    const isRemoving = removingWaitId === wait.id
                    return (
                      <div
                        key={wait.id}
                        className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
                      >
                        <div className="flex items-start gap-2">
                          <Badge variant="referenceLabel" className="mt-0.5 shrink-0">
                            {wait.subtaskSeq > 0 ? `#${wait.subtaskSeq}` : '会话'}
                          </Badge>
                          <span className="min-w-0 flex-1 break-words text-xs font-medium leading-5 text-foreground">
                            {wait.title}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="compactOutline">
                              {wait.status === 'ready'
                                ? '已就绪'
                                : wait.status === 'failed'
                                  ? wait.terminalOutcome === 'waiting_manual'
                                    ? '待人工确认'
                                    : wait.terminalOutcome === 'timeout'
                                      ? '等待超时'
                                      : '终态失败'
                                  : '监测中'}
                            </Badge>
                            {wait.deliveryStatus && wait.deliveryStatus !== 'pending' ? (
                              <Badge variant="compactMuted">
                                {DELIVERY_STATUS_TEXT[wait.deliveryStatus]}
                              </Badge>
                            ) : null}
                            {linkedSubtask ? (
                              <Badge variant="compactOutline">
                                任务：{SUBTASK_STATUS_TEXT[linkedSubtask.status]}
                              </Badge>
                            ) : null}
                            <span className="font-mono text-3xs text-muted-foreground tabular-nums">
                              每 {wait.intervalSec}s · {formatCheckedTime(wait.lastCheckedAt)}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={runningId === wait.id}
                              onClick={() => {
                                setRunningId(wait.id)
                                void onRunProbe(wait.id).finally(() => setRunningId(null))
                              }}
                            >
                              <RefreshCw className="size-3" />
                              立即探测
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() => void onWakeWait(wait.id)}
                            >
                              <Play className="size-3" />
                              唤醒任务
                            </Button>
                            {onRemoveWait ? (
                              <Button
                                type="button"
                                variant={isRemoving ? 'destructive' : 'ghost-muted'}
                                size="icon-xs"
                                aria-label="删除此外部探测并切换任务状态"
                                title="删除探测并切换任务状态"
                                onClick={() =>
                                  setRemovingWaitId((prev) => (prev === wait.id ? null : wait.id))
                                }
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        {wait.lastOutput ? (
                          <p className="break-words font-mono text-3xs leading-4 text-muted-foreground">
                            {wait.lastOutput}
                          </p>
                        ) : null}
                        {wait.deliveryMessage ? (
                          <p className="break-words text-2xs leading-4 text-foreground/80">
                            接棒回执：{wait.deliveryMessage}
                          </p>
                        ) : null}
                        {isRemoving && onRemoveWait ? (
                          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2">
                            <span className="text-2xs text-foreground">
                              删除探测并将 #{wait.subtaskSeq} 切换为：
                            </span>
                            <div className="flex flex-wrap items-center gap-1">
                              {REMOVE_STATUS_CHOICES.map((choice) => (
                                <Button
                                  key={choice.value}
                                  type="button"
                                  variant={choice.value === 'done' ? 'default' : 'outline'}
                                  size="xs"
                                  disabled={submittingRemoveId === wait.id}
                                  onClick={() => {
                                    setSubmittingRemoveId(wait.id)
                                    void onRemoveWait(wait.id, choice.value).finally(() => {
                                      setSubmittingRemoveId(null)
                                      setRemovingWaitId(null)
                                    })
                                  }}
                                >
                                  {choice.label}
                                </Button>
                              ))}
                              <Button
                                type="button"
                                variant="ghost-muted"
                                size="xs"
                                onClick={() => setRemovingWaitId(null)}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="scripts" className="mt-3">
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3">
                <Label variant="dialog-field">沉淀新脚本</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={scriptName}
                    placeholder="脚本名称，如：检查泳道回滚状态"
                    density="compact"
                    onChange={(event) => setScriptName(event.target.value)}
                  />
                  <Input
                    value={scriptPattern}
                    variant="code"
                    density="compact"
                    placeholder="就绪输出正则（如 READY|RUNNING）"
                    onChange={(event) => setScriptPattern(event.target.value)}
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    value={scriptCmd}
                    variant="code"
                    density="compact"
                    placeholder="Shell 命令，如：bytedcli env status --lane ppe_xxx"
                    className="flex-1"
                    onChange={(event) => setScriptCmd(event.target.value)}
                  />
                  <Button type="button" size="sm" onClick={() => void handleAddScript()}>
                    <Plus className="size-3" />
                    加入脚本库
                  </Button>
                </div>
              </div>

              <div className="scrollbar-sleek flex max-h-[38vh] flex-col gap-1.5 overflow-y-auto pr-1">
                {scripts.map((script) => (
                  <div
                    key={script.id}
                    className="flex flex-col gap-1 rounded-lg border border-border bg-card p-2.5"
                  >
                    <div className="flex items-center gap-1.5">
                      <Terminal className="size-3.5 text-muted-foreground" />
                      <span className="text-xs font-medium text-foreground">{script.name}</span>
                      <Badge variant="compactMuted" className="ml-auto">
                        {script.category}
                      </Badge>
                    </div>
                    <code className="truncate font-mono text-3xs text-muted-foreground">
                      {script.command}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
