import { Keyboard, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store/index'
import { keybindingFromInputForAction } from '../../../../shared/keybindings/input'
import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import type { OrchestrationBoardState } from '../../../../shared/orchestration-board/orchestration-board-types'

const SHORTCUT_ITEMS: readonly {
  actionId: Extract<KeybindingActionId, 'orchestrationBoard.toggle' | 'orchestrationInbox.toggle'>
  title: string
  description: string
  fallback: string
}[] = [
  {
    actionId: 'orchestrationBoard.toggle',
    title: '打开 / 收起多需求编排看板',
    description: '在 Orca 内任意页面（含终端与内置浏览器）一键切换浮动看板',
    fallback: '⌘⇧K'
  },
  {
    actionId: 'orchestrationInbox.toggle',
    title: '打开 / 收起待办收件箱浮窗',
    description: '在 Orca 内快速拉出右侧待办收件箱进行录入、分拣或拖拽派单',
    fallback: '⌘⇧L'
  }
]

function ShortcutRow({
  actionId,
  title,
  description,
  fallback
}: (typeof SHORTCUT_ITEMS)[number]): React.JSX.Element {
  const label = useOptionalShortcutLabel(actionId) ?? fallback
  const [recording, setRecording] = useState(false)

  useEffect(() => {
    if (!recording) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setRecording(false)
        return
      }
      const parsed = keybindingFromInputForAction(actionId, event, shortcutPlatform)
      if (!parsed.ok) {
        return
      }
      setRecording(false)
      void useAppStore
        .getState()
        .setKeybindingOverride(actionId, [parsed.value])
        .then(() => toast.success(`已更新「${title}」快捷键`))
        .catch(() => toast.error('保存快捷键失败'))
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recording, actionId, title])

  const handleReset = async () => {
    await useAppStore.getState().resetKeybindingOverride(actionId)
    toast.success(`已恢复「${title}」默认快捷键`)
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-foreground">{title}</div>
        <p className="text-2xs text-muted-foreground">{description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Badge variant="compactOutline">{recording ? '请按下组合键...' : label}</Badge>
        <Button
          type="button"
          variant={recording ? 'default' : 'secondary'}
          size="xs"
          onClick={() => setRecording((prev) => !prev)}
        >
          <Keyboard className="size-3" />
          {recording ? '取消' : '自定义'}
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={`恢复${title}默认快捷键`}
          onClick={() => void handleReset()}
        >
          <RotateCcw className="size-3" />
        </Button>
      </div>
    </div>
  )
}

export function OrchestrationShortcutSettingsTab({
  state,
  onCommitState
}: {
  state: OrchestrationBoardState
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}): React.JSX.Element {
  const floatingTriggersEnabled = state.floatingTriggersEnabled !== false

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-foreground">
            macOS 全局桌面浮窗（切出 Orca 自动悬浮）
          </div>
          <p className="text-2xs text-muted-foreground">
            切到其他应用时在屏幕右侧贴边悬浮快速待办捕获胶囊；关闭后彻底不在桌面悬浮。
          </p>
        </div>
        <Switch
          checked={state.outsideCaptureEnabled}
          aria-label="启用 macOS 全局桌面浮窗"
          onCheckedChange={(checked) => {
            void window.api.orchestrationBoard
              .setOutsideCapture(checked)
              .then(() =>
                toast.success(checked ? '已开启全局桌面浮窗' : '已关闭全局桌面浮窗，不再悬浮桌面')
              )
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-foreground">
            窗口内边缘悬浮入口（右侧待办/看板竖条与浮动按钮）
          </div>
          <p className="text-2xs text-muted-foreground">
            关闭后隐藏 Orca
            主窗口内的贴边竖条与右下角按钮，保持画面零遮挡；仍可通过左侧栏图标或下方快捷键随时呼出。
          </p>
        </div>
        <Switch
          checked={floatingTriggersEnabled}
          aria-label="显示窗口内边缘悬浮入口"
          onCheckedChange={(checked) => {
            void onCommitState({ ...state, floatingTriggersEnabled: checked }).then(() =>
              toast.success(
                checked
                  ? '已显示窗口内边缘悬浮入口'
                  : '已隐藏窗口内边缘悬浮入口，可用左侧栏图标或快捷键呼出'
              )
            )
          }}
        />
      </div>

      {SHORTCUT_ITEMS.map((item) => (
        <ShortcutRow key={item.actionId} {...item} />
      ))}
      <div className="rounded-lg border border-border bg-muted/25 p-3 text-2xs text-muted-foreground">
        关闭规则：打开多需求编排看板或待办收件箱浮窗后，直接按{' '}
        <span className="font-mono text-foreground">⌘W</span>（Windows/Linux 为{' '}
        <span className="font-mono text-foreground">Ctrl+W</span>
        ）即可关闭当前浮窗，不会误关底层工作区对话；上述快捷键也可在 Orca 原生「设置 →
        快捷键」中同步管理。
      </div>
    </div>
  )
}
