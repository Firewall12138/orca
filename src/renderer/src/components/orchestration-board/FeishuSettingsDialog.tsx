import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type {
  EngineSelection,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { AgentPreferencesSettingsTab } from './AgentPreferencesSettingsTab'
import { EngineTriplePicker } from './EngineTriplePicker'
import { FeishuBridgeSettingsTab } from './FeishuBridgeSettingsTab'
import { MemoryBackendSettingsTab } from './MemoryBackendSettingsTab'
import { OrchestrationShortcutSettingsTab } from './OrchestrationShortcutSettingsTab'

type FeishuSettingsDialogProps = {
  open: boolean
  state: OrchestrationBoardState
  onClose: () => void
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}

export function FeishuSettingsDialog({
  open,
  state,
  onClose,
  onCommitState
}: FeishuSettingsDialogProps): React.JSX.Element {
  const [syncingBots, setSyncingBots] = useState(false)

  const updateBotEngine = (botId: string, engine: EngineSelection) => {
    void onCommitState({
      ...state,
      vocaloidRoster: state.vocaloidRoster.map((bot) =>
        bot.id === botId ? { ...bot, defaultEngine: engine } : bot
      )
    })
  }

  const handleSyncVocaloidBots = async () => {
    setSyncingBots(true)
    try {
      const res = await window.api.orchestrationBoard.provisionVocaloidBots(true)
      if (res.errors.length > 0) {
        toast.error(`同步部分失败：${res.errors.join('；')}`)
        return
      }
      toast.success(
        `已同步 8 位 Vocaloid 机器人（新建 ${res.created.length}，更新 ${res.updated.length}）`
      )
    } finally {
      setSyncingBots(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>编排配置、飞书桥接与角色槽位</DialogTitle>
          <DialogDescription>
            统一管理飞书原生派单接入、Vocaloid 8 槽位默认引擎、记忆向量后端与全局安全红线。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="feishu">
          <TabsList>
            <TabsTrigger value="feishu">飞书桥接</TabsTrigger>
            <TabsTrigger value="agents">智能体管理</TabsTrigger>
            <TabsTrigger value="roster">Vocaloid 8 槽位</TabsTrigger>
            <TabsTrigger value="memory">记忆后端与红线</TabsTrigger>
            <TabsTrigger value="shortcuts">快捷键</TabsTrigger>
          </TabsList>

          <TabsContent value="agents" className="mt-3">
            <AgentPreferencesSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>

          <TabsContent value="feishu" className="mt-3">
            <FeishuBridgeSettingsTab
              key={`${state.feishu.appId}-${state.feishu.enabled}-${state.feishu.defaultRoute}`}
              feishu={state.feishu}
              onStateUpdated={(next) => void onCommitState(next)}
            />
          </TabsContent>

          <TabsContent value="roster" className="mt-3">
            <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2 text-2xs text-muted-foreground">
              <span>
                一键补齐并同步全部 8 位 Vocaloid 系统机器人、角色设定与默认引擎（保留自定义头像）。
              </span>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={syncingBots}
                onClick={() => void handleSyncVocaloidBots()}
              >
                <RefreshCw className={syncingBots ? 'size-3 animate-spin' : 'size-3'} />
                同步 8 位机器人
              </Button>
            </div>
            <div className="scrollbar-sleek flex max-h-[56vh] flex-col gap-2 overflow-x-hidden overflow-y-auto pr-1">
              {state.vocaloidRoster.map((bot) => (
                <div
                  key={bot.id}
                  className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5"
                >
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                        #{bot.order}
                      </span>
                      <span className="truncate text-xs font-medium text-foreground">
                        {bot.name}
                      </span>
                      <Badge variant="compactMuted" className="shrink-0">
                        {bot.roleLabel}
                      </Badge>
                    </div>
                    <Badge variant="compactOutline" className="shrink-0">
                      {bot.status === 'active' ? '常驻' : '待命'}
                    </Badge>
                  </div>
                  <EngineTriplePicker
                    catalog={state.agentCatalog}
                    agentPreferences={state.agentPreferences}
                    value={bot.defaultEngine}
                    onChange={(next) => updateBotEngine(bot.id, next)}
                    compact
                    className="w-full"
                  />
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="memory" className="mt-3">
            <MemoryBackendSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>

          <TabsContent value="shortcuts" className="mt-3">
            <OrchestrationShortcutSettingsTab />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
