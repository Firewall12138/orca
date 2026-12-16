import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { VOCALOID_EXPANSION_BOTS } from '../../../../shared/orchestration-board/orchestration-bot-config'

type VocaloidExpansionPackPickerProps = {
  enabledIds: readonly string[]
  disabled: boolean
  onChangeEnabledIds: (nextIds: string[]) => void
}

/** 5 optional Vocaloid expansion bots that can be enabled individually (0..5) alongside the 3 core bots. */
export function VocaloidExpansionPackPicker({
  enabledIds,
  disabled,
  onChangeEnabledIds
}: VocaloidExpansionPackPickerProps): React.JSX.Element {
  const toggleOne = (rosterId: string, checked: boolean) => {
    const next = checked
      ? enabledIds.includes(rosterId)
        ? [...enabledIds]
        : [...enabledIds, rosterId]
      : enabledIds.filter((id) => id !== rosterId)
    onChangeEnabledIds(next)
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-2xs font-medium text-foreground">
            5 位拓展机器人包（已开 {enabledIds.length}/5）
          </div>
          <p className="text-3xs text-muted-foreground">
            按需任选开启 1 个或多个；取消勾选后在桌面侧边栏与手机 APP 中同步隐藏并暂停（保留历史）。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={disabled || enabledIds.length === VOCALOID_EXPANSION_BOTS.length}
            onClick={() => onChangeEnabledIds(VOCALOID_EXPANSION_BOTS.map((bot) => bot.rosterId))}
          >
            全开
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={disabled || enabledIds.length === 0}
            onClick={() => onChangeEnabledIds([])}
          >
            全关
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {VOCALOID_EXPANSION_BOTS.map((exp) => {
          const checked = enabledIds.includes(exp.rosterId)
          return (
            <label
              key={exp.rosterId}
              className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-2xs"
            >
              <Checkbox
                size="sm"
                checked={checked}
                disabled={disabled}
                onCheckedChange={(next) => toggleOne(exp.rosterId, next === true)}
                className="mt-0.5"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">
                  #{exp.order} {exp.name}
                </span>
                <span className="block truncate text-3xs text-muted-foreground">
                  {exp.specialty}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
