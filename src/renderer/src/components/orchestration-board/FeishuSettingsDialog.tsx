import { Badge } from '@/components/ui/badge'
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
import { EngineTriplePicker } from './EngineTriplePicker'
import { FeishuBridgeSettingsTab } from './FeishuBridgeSettingsTab'
import { MemoryBackendSettingsTab } from './MemoryBackendSettingsTab'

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
  const updateBotEngine = (botId: string, engine: EngineSelection) => {
    void onCommitState({
      ...state,
      vocaloidRoster: state.vocaloidRoster.map((bot) =>
        bot.id === botId ? { ...bot, defaultEngine: engine } : bot
      )
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>编排配置、飞书桥接与角色槽位</DialogTitle>
          <DialogDescription>
            统一管理飞书原生派单接入、Vocaloid 8 槽位默认引擎、记忆向量后端与全局安全红线。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="feishu">
          <TabsList>
            <TabsTrigger value="feishu">飞书桥接</TabsTrigger>
            <TabsTrigger value="roster">Vocaloid 8 槽位</TabsTrigger>
            <TabsTrigger value="memory">记忆后端与红线</TabsTrigger>
          </TabsList>

          <TabsContent value="feishu" className="mt-3">
            <FeishuBridgeSettingsTab
              key={`${state.feishu.appId}-${state.feishu.enabled}-${state.feishu.defaultRoute}`}
              feishu={state.feishu}
              onStateUpdated={(next) => void onCommitState(next)}
            />
          </TabsContent>

          <TabsContent value="roster" className="mt-3">
            <div className="scrollbar-sleek flex max-h-[54vh] flex-col gap-2 overflow-y-auto pr-1">
              {state.vocaloidRoster.map((bot) => (
                <div
                  key={bot.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-2xs text-muted-foreground">#{bot.order}</span>
                    <span className="text-xs font-medium text-foreground">{bot.name}</span>
                    <Badge variant="compactMuted">{bot.roleLabel}</Badge>
                    <Badge variant="compactOutline">
                      {bot.status === 'active' ? '常驻' : '待命'}
                    </Badge>
                  </div>
                  <EngineTriplePicker
                    catalog={state.agentCatalog}
                    value={bot.defaultEngine}
                    onChange={(next) => updateBotEngine(bot.id, next)}
                    compact
                    className="sm:w-[320px]"
                  />
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="memory" className="mt-3">
            <MemoryBackendSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
