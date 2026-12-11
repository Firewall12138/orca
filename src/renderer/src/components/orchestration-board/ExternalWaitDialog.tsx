import { Play, Plus, RefreshCw, Terminal } from 'lucide-react'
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
  ExternalWaitItem,
  ProbeScriptItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'

type ExternalWaitDialogProps = {
  open: boolean
  waits: readonly ExternalWaitItem[]
  scripts: readonly ProbeScriptItem[]
  bindingSubtask: SubtaskItem | null
  onClose: () => void
  onBindWait: (input: {
    subtask: SubtaskItem
    title: string
    scriptId: string | null
    customCommand: string | null
  }) => Promise<void>
  onRunProbe: (waitId: string) => Promise<void>
  onWakeWait: (waitId: string) => Promise<void>
  onAddScript: (script: Omit<ProbeScriptItem, 'id'>) => Promise<void>
}

export function ExternalWaitDialog({
  open,
  waits,
  scripts,
  bindingSubtask,
  onClose,
  onBindWait,
  onRunProbe,
  onWakeWait,
  onAddScript
}: ExternalWaitDialogProps): React.JSX.Element {
  const [waitTitle, setWaitTitle] = useState('')
  const [selectedScriptId, setSelectedScriptId] = useState<string>(scripts[0]?.id ?? 'custom')
  const [customCommand, setCustomCommand] = useState('')
  const [scriptName, setScriptName] = useState('')
  const [scriptCmd, setScriptCmd] = useState('')
  const [scriptPattern, setScriptPattern] = useState('READY|OK|SUCCESS')
  const [runningId, setRunningId] = useState<string | null>(null)

  const handleBind = async () => {
    if (!bindingSubtask) {
      return
    }
    await onBindWait({
      subtask: bindingSubtask,
      title: waitTitle.trim() || `等待外部依赖 (#${bindingSubtask.seq})`,
      scriptId: selectedScriptId === 'custom' ? null : selectedScriptId,
      customCommand: selectedScriptId === 'custom' ? customCommand.trim() : null
    })
    setWaitTitle('')
    setCustomCommand('')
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
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>等外部与 0-Token 脚本探针库</DialogTitle>
          <DialogDescription>
            每条外部等待强绑定对应小任务；探针就绪后自动唤醒该任务，高频检测动作可沉淀为脚本复用。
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
                  waits.map((wait) => (
                    <div
                      key={wait.id}
                      className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="referenceLabel">#{wait.subtaskSeq}</Badge>
                          <span className="truncate text-xs font-medium text-foreground">
                            {wait.title}
                          </span>
                          <Badge variant="compactOutline">
                            {wait.status === 'ready'
                              ? '已就绪'
                              : wait.status === 'failed'
                                ? '检测失败'
                                : '监测中'}
                          </Badge>
                        </div>
                        {wait.lastOutput ? (
                          <p className="mt-1 truncate font-mono text-3xs text-muted-foreground">
                            {wait.lastOutput}
                          </p>
                        ) : null}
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
                      </div>
                    </div>
                  ))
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
