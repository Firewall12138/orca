import { Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { isVocaloidCoreBotName } from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  AvailableBotSummary,
  BotCapabilityRole,
  EngineSelection,
  OrchestrationBoardState,
  OrchestrationBotConfig
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { EngineTriplePicker } from './EngineTriplePicker'

const UNBOUND_VALUE = '__none__'

const CAPABILITY_OPTIONS: readonly {
  role: BotCapabilityRole
  label: string
  description: string
}[] = [
  {
    role: 'dispatcher',
    label: '调度路由',
    description: '承接待办直派与飞书入站，按需求 / 大任务 / 小任务精准分派'
  },
  {
    role: 'intake',
    label: '待办分拣',
    description: '静默整理待办标题、摘要与归属建议，不私自开工'
  },
  {
    role: 'memory',
    label: '记忆整理',
    description: '后台提炼任务定论、压缩合并上下文并维护分支 L2 记忆'
  }
]

const ROLE_BINDING_ROWS: readonly {
  key: 'dispatcherBotId' | 'intakeBotId' | 'memoryBotId'
  label: string
  hint: string
}[] = [
  {
    key: 'dispatcherBotId',
    label: '总控调度（原 Miku）',
    hint: '自动路由无法判断归属或含截图时转交的 Bot'
  },
  {
    key: 'intakeBotId',
    label: '待办分拣（原 GUMI）',
    hint: '写入分拣记忆与待办活动记录的 Bot'
  },
  {
    key: 'memoryBotId',
    label: '记忆整理（原 Teto）',
    hint: '写入合并压缩与记忆合流记录的 Bot'
  }
]

type BotRoleBindingsSectionProps = {
  state: OrchestrationBoardState
  botConfig: OrchestrationBotConfig
  availableBots: AvailableBotSummary[]
  selectableBots: AvailableBotSummary[]
  busyAction: string | null
  showPresetEngines: boolean
  onUpdateRoleBinding: (
    key: 'dispatcherBotId' | 'intakeBotId' | 'memoryBotId',
    value: string
  ) => void
  onUpdateRosterEngine: (botId: string, engine: EngineSelection) => void
  onRefreshBots: () => Promise<void>
  onSetBusyAction: (action: string | null) => void
}

export function BotRoleBindingsSection({
  state,
  botConfig,
  availableBots,
  selectableBots,
  busyAction,
  showPresetEngines,
  onUpdateRoleBinding,
  onUpdateRosterEngine,
  onRefreshBots,
  onSetBusyAction
}: BotRoleBindingsSectionProps): React.JSX.Element {
  const [manualInjectTargetId, setManualInjectTargetId] = useState('')
  const [draftCapsByBotId, setDraftCapsByBotId] = useState<
    Record<string, BotCapabilityRole[] | undefined>
  >({})

  const selectedInjectBot = useMemo(() => {
    if (manualInjectTargetId) {
      const matched = availableBots.find((bot) => bot.id === manualInjectTargetId)
      if (matched) {
        return matched
      }
    }
    return availableBots.find((bot) => !bot.isVocaloidPreset) ?? availableBots[0] ?? null
  }, [availableBots, manualInjectTargetId])

  const injectTargetId = selectedInjectBot?.id ?? ''
  const selectedCaps = selectedInjectBot
    ? (draftCapsByBotId[selectedInjectBot.id] ?? selectedInjectBot.injectedCapabilities)
    : []

  const toggleCapability = (role: BotCapabilityRole, checked: boolean) => {
    if (!selectedInjectBot) {
      return
    }
    const botId = selectedInjectBot.id
    const base = draftCapsByBotId[botId] ?? selectedInjectBot.injectedCapabilities
    const next = checked
      ? base.includes(role)
        ? base
        : [...base, role]
      : base.filter((item) => item !== role)
    setDraftCapsByBotId((prev) => ({ ...prev, [botId]: next }))
  }

  const handleSaveCapabilities = async () => {
    if (!selectedInjectBot) {
      return
    }
    onSetBusyAction('inject')
    try {
      const res = await window.api.orchestrationBoard.setBotCapabilities({
        botId: selectedInjectBot.id,
        capabilities: selectedCaps
      })
      if (!res.ok) {
        toast.error(res.error ?? '写入 Bot 能力设定失败')
        return
      }
      await onRefreshBots()
      setDraftCapsByBotId((prev) => {
        const next = { ...prev }
        delete next[selectedInjectBot.id]
        return next
      })
      toast.success(
        res.injectedCapabilities.length > 0
          ? `已为「${res.botName}」写入 ${res.injectedCapabilities.length} 项编排能力（保留原有 SOUL 设定）`
          : `已从「${res.botName}」移除编排能力块`
      )
    } finally {
      onSetBusyAction(null)
    }
  }

  return (
    <>
      <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground">
            看板功能角色绑定（与内置机器人完全解耦）
          </div>
          <p className="text-2xs text-muted-foreground">
            可将调度、分拣、记忆三个看板角色绑定到你自己的任意
            Bot；选择「不绑定」时后台仍通过轻量模型正常运作。
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {ROLE_BINDING_ROWS.map((row) => (
            <div key={row.key} className="flex flex-col gap-1">
              <Label variant="settings" title={row.hint}>
                {row.label}
              </Label>
              <Select
                value={botConfig.roleBindings[row.key] ?? UNBOUND_VALUE}
                onValueChange={(value) => onUpdateRoleBinding(row.key, value)}
              >
                <SelectTrigger size="sm" density="compact" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNBOUND_VALUE}>
                    {botConfig.vocaloidPresetEnabled && !botConfig.hideVocaloidPresetBots
                      ? '跟随内置预设'
                      : '不绑定（仅轻量模型）'}
                  </SelectItem>
                  {selectableBots.map((bot) => (
                    <SelectItem key={bot.id} value={bot.id}>
                      {bot.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>

        <div className="mt-1 flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
              <Sparkles className="size-3 text-muted-foreground" />
              <span>向自建 Bot 注入编排能力（非破坏追加到 SOUL.md）</span>
            </div>
            <div className="w-44">
              <Select
                value={injectTargetId || UNBOUND_VALUE}
                onValueChange={setManualInjectTargetId}
              >
                <SelectTrigger size="sm" density="compact" className="w-full">
                  <SelectValue placeholder="选择目标 Bot" />
                </SelectTrigger>
                <SelectContent>
                  {availableBots.length === 0 ? (
                    <SelectItem value={UNBOUND_VALUE}>暂无可用 Bot</SelectItem>
                  ) : (
                    availableBots.map((bot) => (
                      <SelectItem key={bot.id} value={bot.id}>
                        {bot.name}
                        {bot.isVocaloidPreset ? '（预设）' : ''}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CAPABILITY_OPTIONS.map((cap) => {
              const checked = selectedCaps.includes(cap.role)
              return (
                <label
                  key={cap.role}
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-card p-2 text-2xs"
                >
                  <Checkbox
                    size="sm"
                    checked={checked}
                    disabled={!selectedInjectBot}
                    onCheckedChange={(next) => toggleCapability(cap.role, next === true)}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{cap.label}</span>
                    <span className="block text-3xs text-muted-foreground">{cap.description}</span>
                  </span>
                </label>
              )
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-3xs text-muted-foreground">
              能力片段以独立注释块写入目标 Bot 的
              SOUL.md，可重复更新或取消勾选卸载，不会覆盖原有设定。
            </span>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              disabled={!selectedInjectBot || busyAction !== null}
              onClick={() => void handleSaveCapabilities()}
            >
              保存能力到 Bot
            </Button>
          </div>
        </div>
      </section>

      {botConfig.vocaloidPresetEnabled && showPresetEngines ? (
        <section className="flex flex-col gap-2">
          {state.vocaloidRoster
            .filter(
              (bot) =>
                isVocaloidCoreBotName(bot.name) || botConfig.enabledExpansionBotIds.includes(bot.id)
            )
            .map((bot) => (
              <div
                key={bot.id}
                className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5"
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                      #{bot.order}
                    </span>
                    <span className="truncate text-xs font-medium text-foreground">{bot.name}</span>
                    <Badge variant="compactMuted" className="shrink-0">
                      {bot.roleLabel}
                    </Badge>
                  </div>
                  <Badge variant="compactOutline" className="shrink-0">
                    {isVocaloidCoreBotName(bot.name) ? '核心' : '拓展'}
                  </Badge>
                </div>
                <EngineTriplePicker
                  catalog={state.agentCatalog}
                  agentPreferences={state.agentPreferences}
                  value={bot.defaultEngine}
                  onChange={(next) => onUpdateRosterEngine(bot.id, next)}
                  compact
                  className="w-full"
                />
              </div>
            ))}
        </section>
      ) : null}
    </>
  )
}
