import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'
import { AgentPreferencesSettingsTab } from './AgentPreferencesSettingsTab'
import { BotConfigSettingsTab } from './BotConfigSettingsTab'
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
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>编排配置、飞书桥接与机器人角色</DialogTitle>
          <DialogDescription>
            统一管理飞书接入、直交目标与 Bot 解耦绑定、内置预设机器人开关、记忆后端与浮窗快捷键。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="feishu">
          <TabsList>
            <TabsTrigger value="feishu">飞书桥接</TabsTrigger>
            <TabsTrigger value="agents">智能体管理</TabsTrigger>
            <TabsTrigger value="roster">机器人与角色</TabsTrigger>
            <TabsTrigger value="memory">记忆后端与红线</TabsTrigger>
            <TabsTrigger value="shortcuts">浮窗与快捷键</TabsTrigger>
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
            <BotConfigSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>

          <TabsContent value="memory" className="mt-3">
            <MemoryBackendSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>

          <TabsContent value="shortcuts" className="mt-3">
            <OrchestrationShortcutSettingsTab state={state} onCommitState={onCommitState} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
