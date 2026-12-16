import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type {
  AvailableBotSummary,
  OrchestrationBotConfig
} from '../../../../shared/orchestration-board/orchestration-board-types'

const UNBOUND_VALUE = '__none__'

type BotDirectDispatchSectionProps = {
  botConfig: OrchestrationBotConfig
  availableBots: AvailableBotSummary[]
  selectableBots: AvailableBotSummary[]
  loadingBots: boolean
  onRefreshBots: () => void
  onUpdateDirectDispatch: (patch: Partial<OrchestrationBotConfig['directDispatch']>) => void
}

export function BotDirectDispatchSection({
  botConfig,
  availableBots,
  selectableBots,
  loadingBots,
  onRefreshBots,
  onUpdateDirectDispatch
}: BotDirectDispatchSectionProps): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground">待办与浮窗「直交」按钮配置</div>
          <p className="text-2xs text-muted-foreground">
            统一控制待办收件箱与桌面浮窗右下角「直交」按钮的投递方式，无需在紧凑待办栏里重复切换。
          </p>
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={loadingBots}
          onClick={onRefreshBots}
        >
          <RefreshCw className={loadingBots ? 'size-3 animate-spin' : 'size-3'} />
          刷新列表
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label variant="settings">直交模式</Label>
          <Select
            value={botConfig.directDispatch.mode}
            onValueChange={(value) => {
              const mode = value === 'bot_chat' ? 'bot_chat' : 'board_auto'
              if (mode === 'bot_chat' && !botConfig.directDispatch.targetBotId) {
                const first = selectableBots[0] ?? availableBots[0]
                onUpdateDirectDispatch({
                  mode,
                  targetBotId: first?.id ?? null,
                  targetBotName: first?.name ?? null
                })
                return
              }
              onUpdateDirectDispatch({ mode })
            }}
          >
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="board_auto">看板自动派单（路由至需求/大任务）</SelectItem>
              <SelectItem value="bot_chat">直交指定 Bot（由所选机器人处理）</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {botConfig.directDispatch.mode === 'bot_chat' ? (
          <div className="flex flex-col gap-1">
            <Label variant="settings">目标 Bot</Label>
            <Select
              value={botConfig.directDispatch.targetBotId ?? UNBOUND_VALUE}
              onValueChange={(value) => {
                if (value === UNBOUND_VALUE) {
                  onUpdateDirectDispatch({ targetBotId: null, targetBotName: null })
                  return
                }
                const picked = availableBots.find((bot) => bot.id === value)
                onUpdateDirectDispatch({
                  targetBotId: value,
                  targetBotName: picked?.name ?? null
                })
              }}
            >
              <SelectTrigger size="sm" density="compact" className="w-full">
                <SelectValue placeholder="请选择一个 Bot" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNBOUND_VALUE}>请选择 Bot...</SelectItem>
                {selectableBots.map((bot) => (
                  <SelectItem key={bot.id} value={bot.id}>
                    {bot.name}（{bot.agent}）{bot.isVocaloidPreset ? ' · 预设' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {botConfig.directDispatch.mode === 'bot_chat' ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-2xs font-medium text-foreground">每次直交开新对话</div>
              <p className="text-3xs text-muted-foreground">
                开启后在目标 Bot 下创建独立新会话 Tab 执行，不污染原有主对话（Home Chat）上下文。
              </p>
            </div>
            <Switch
              checked={botConfig.directDispatch.openNewChat}
              aria-label="每次直交开新对话"
              onCheckedChange={(checked) => onUpdateDirectDispatch({ openNewChat: checked })}
            />
          </div>
          {botConfig.directDispatch.openNewChat ? (
            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
              <div className="min-w-0">
                <div className="text-2xs font-medium text-foreground">发出后自动切到新对话</div>
                <p className="text-3xs text-muted-foreground">
                  关闭时在后台静默开启新对话并弹出提示；开启后会立即切换到该 Bot 的新对话标签页。
                </p>
              </div>
              <Switch
                checked={botConfig.directDispatch.focusNewChat}
                aria-label="发出后自动切到新对话"
                onCheckedChange={(checked) => onUpdateDirectDispatch({ focusNewChat: checked })}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
