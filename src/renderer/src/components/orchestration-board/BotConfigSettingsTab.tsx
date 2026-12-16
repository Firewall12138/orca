import { Bot, EyeOff, RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  isBotHiddenByBoardConfig,
  normalizeOrchestrationBotConfig
} from '../../../../shared/orchestration-board/orchestration-bot-config'
import type {
  AvailableBotSummary,
  EngineSelection,
  OrchestrationBoardState,
  OrchestrationBotConfig
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { BotDirectDispatchSection } from './BotDirectDispatchSection'
import { BotRoleBindingsSection } from './BotRoleBindingsSection'
import { VocaloidExpansionPackPicker } from './VocaloidExpansionPackPicker'

const UNBOUND_VALUE = '__none__'

type BotConfigSettingsTabProps = {
  state: OrchestrationBoardState
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}

export function BotConfigSettingsTab({
  state,
  onCommitState
}: BotConfigSettingsTabProps): React.JSX.Element {
  const botConfig = useMemo(
    () => normalizeOrchestrationBotConfig(state.botConfig),
    [state.botConfig]
  )
  const [availableBots, setAvailableBots] = useState<AvailableBotSummary[]>([])
  const [loadingBots, setLoadingBots] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [confirmRemovePresets, setConfirmRemovePresets] = useState(false)
  const [showPresetEngines, setShowPresetEngines] = useState(false)

  const refreshBots = useCallback(async () => {
    setLoadingBots(true)
    try {
      const list = await window.api.orchestrationBoard.listBots()
      setAvailableBots(list)
    } finally {
      setLoadingBots(false)
    }
  }, [])

  useEffect(() => {
    void refreshBots()
  }, [refreshBots])

  const existingPresetCount = useMemo(
    () => availableBots.filter((bot) => bot.isVocaloidPreset).length,
    [availableBots]
  )

  const selectableBots = useMemo(
    () => availableBots.filter((bot) => !isBotHiddenByBoardConfig(bot, botConfig)),
    [availableBots, botConfig]
  )

  const enabledPresetCount = 3 + botConfig.enabledExpansionBotIds.length

  const commitBotConfig = (patch: Partial<OrchestrationBotConfig>) => {
    void onCommitState({
      ...state,
      botConfig: normalizeOrchestrationBotConfig({ ...botConfig, ...patch })
    })
  }

  const updateDirectDispatch = (patch: Partial<OrchestrationBotConfig['directDispatch']>) => {
    commitBotConfig({
      directDispatch: {
        ...botConfig.directDispatch,
        ...patch
      }
    })
  }

  const updateRoleBinding = (
    key: 'dispatcherBotId' | 'intakeBotId' | 'memoryBotId',
    value: string
  ) => {
    commitBotConfig({
      roleBindings: {
        ...botConfig.roleBindings,
        [key]: value === UNBOUND_VALUE ? null : value
      }
    })
  }

  const updateRosterEngine = (botId: string, engine: EngineSelection) => {
    void onCommitState({
      ...state,
      vocaloidRoster: state.vocaloidRoster.map((bot) =>
        bot.id === botId ? { ...bot, defaultEngine: engine } : bot
      )
    })
  }

  const handleTogglePresetEnabled = async (enabled: boolean) => {
    setBusyAction('preset')
    try {
      const res = await window.api.orchestrationBoard.setVocaloidPresetEnabled(enabled)
      await refreshBots()
      if (enabled) {
        const err = res.provision?.errors ?? []
        if (err.length > 0) {
          toast.error(`启用预设部分失败：${err.join('；')}`)
          return
        }
        toast.success(
          `已启用 3 位核心 Vocaloid 机器人（新建 ${res.provision?.created.length ?? 0}，更新 ${res.provision?.updated.length ?? 0}）；其余 5 位拓展包可按需勾选`
        )
      } else {
        toast.success('已关闭内置 Vocaloid 预设包（桌面与手机端均已隐藏并暂停）')
      }
    } finally {
      setBusyAction(null)
    }
  }

  const handleTogglePresetHidden = async (hidden: boolean) => {
    setBusyAction('hide')
    try {
      const res = await window.api.orchestrationBoard.setVocaloidPresetHidden(hidden)
      await refreshBots()
      toast.success(
        hidden
          ? `已在桌面与手机端隐藏并暂停 ${res.affectedNames.length || existingPresetCount} 个内置预设机器人`
          : '已在桌面与手机端恢复显示已启用的预设机器人'
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleSetExpansionBots = async (nextIds: string[]) => {
    setBusyAction('expansion')
    try {
      const res = await window.api.orchestrationBoard.setVocaloidExpansionBots(nextIds)
      await refreshBots()
      const errs = res.provision?.errors ?? []
      if (errs.length > 0) {
        toast.error(`拓展包更新部分失败：${errs.join('；')}`)
        return
      }
      toast.success(
        nextIds.length > 0
          ? `已启用 ${nextIds.length} 位拓展机器人（桌面与手机端同步生效）`
          : '已关闭全部 5 位拓展机器人（仅保留 3 位核心机器人）'
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleSyncVocaloidBots = async () => {
    setBusyAction('sync')
    try {
      const res = await window.api.orchestrationBoard.provisionVocaloidBots(true)
      await refreshBots()
      if (res.errors.length > 0) {
        toast.error(`同步部分失败：${res.errors.join('；')}`)
        return
      }
      toast.success(
        `已同步 ${enabledPresetCount} 位已启用预设机器人（新建 ${res.created.length}，更新 ${res.updated.length}）`
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRemovePresetBots = async () => {
    setBusyAction('remove')
    try {
      const res = await window.api.orchestrationBoard.removeVocaloidPresetBots(false)
      setConfirmRemovePresets(false)
      await refreshBots()
      if (res.errors.length > 0) {
        toast.error(`清理部分失败：${res.errors.join('；')}`)
        return
      }
      toast.success(
        res.removed.length > 0
          ? `已从 Orca 移除 ${res.removed.length} 个内置预设机器人（磁盘目录已保留备份）`
          : '当前没有已创建的内置预设机器人'
      )
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="scrollbar-sleek flex max-h-[60vh] flex-col gap-3 overflow-x-hidden overflow-y-auto pr-1">
      <BotDirectDispatchSection
        botConfig={botConfig}
        availableBots={availableBots}
        selectableBots={selectableBots}
        loadingBots={loadingBots}
        onRefreshBots={() => void refreshBots()}
        onUpdateDirectDispatch={updateDirectDispatch}
      />

      {/* 2. Built-in Vocaloid Preset Pack Toggle & One-Click Hide */}
      <section className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Bot className="size-3.5 text-muted-foreground" />
              <span>内置 Vocaloid 预设包（3 核心 + 5 拓展）</span>
              <Badge variant="compactMuted">
                {botConfig.vocaloidPresetEnabled ? `已启用 ${enabledPresetCount}/8` : '默认关闭'}
              </Badge>
            </div>
            <p className="text-2xs text-muted-foreground">
              默认不自动创建；开启后默认只启用 3 位核心机器人（Miku 总控 / Teto 记忆 / GUMI
              分拣），其余 5 位拓展机器人可按需单独选开。
            </p>
          </div>
          <Switch
            checked={botConfig.vocaloidPresetEnabled}
            disabled={busyAction !== null}
            aria-label="启用内置 Vocaloid 预设包"
            onCheckedChange={(checked) => void handleTogglePresetEnabled(checked)}
          />
        </div>

        {botConfig.vocaloidPresetEnabled ? (
          <VocaloidExpansionPackPicker
            enabledIds={botConfig.enabledExpansionBotIds}
            disabled={busyAction !== null || botConfig.hideVocaloidPresetBots}
            onChangeEnabledIds={(nextIds) => void handleSetExpansionBots(nextIds)}
          />
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/20 p-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
              <EyeOff className="size-3 text-muted-foreground" />
              <span>一键隐藏内置预设机器人（{existingPresetCount} 个）</span>
            </div>
            <p className="text-3xs text-muted-foreground">
              在桌面左侧栏与手机 APP
              中同步隐藏并暂停内置预设机器人，保留全部历史对话与记忆，随时可恢复。
            </p>
          </div>
          <Switch
            checked={botConfig.hideVocaloidPresetBots}
            disabled={busyAction !== null}
            aria-label="一键隐藏内置预设机器人"
            onCheckedChange={(checked) => void handleTogglePresetHidden(checked)}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {botConfig.vocaloidPresetEnabled ? (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={busyAction !== null}
                onClick={() => void handleSyncVocaloidBots()}
              >
                <RefreshCw className={busyAction === 'sync' ? 'size-3 animate-spin' : 'size-3'} />
                同步已启用预设（{enabledPresetCount} 位）
              </Button>
            ) : null}
            {botConfig.vocaloidPresetEnabled ? (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                onClick={() => setShowPresetEngines((prev) => !prev)}
              >
                {showPresetEngines ? '收起预设槽位引擎' : '展开预设槽位引擎'}
              </Button>
            ) : null}
          </div>

          {existingPresetCount > 0 ? (
            confirmRemovePresets ? (
              <div className="flex items-center gap-1.5">
                <span className="text-3xs text-destructive">
                  确认移除 {existingPresetCount} 个预设机器人？
                </span>
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={busyAction !== null}
                  onClick={() => void handleRemovePresetBots()}
                >
                  确认移除
                </Button>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  onClick={() => setConfirmRemovePresets(false)}
                >
                  取消
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost-muted"
                size="xs"
                disabled={busyAction !== null}
                onClick={() => setConfirmRemovePresets(true)}
              >
                <Trash2 className="size-3" />
                清理已建预设机器人
              </Button>
            )
          ) : null}
        </div>
      </section>

      <BotRoleBindingsSection
        state={state}
        botConfig={botConfig}
        availableBots={availableBots}
        selectableBots={selectableBots}
        busyAction={busyAction}
        showPresetEngines={showPresetEngines}
        onUpdateRoleBinding={updateRoleBinding}
        onUpdateRosterEngine={updateRosterEngine}
        onRefreshBots={refreshBots}
        onSetBusyAction={setBusyAction}
      />
    </div>
  )
}
