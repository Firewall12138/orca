import { LayoutGrid } from 'lucide-react'
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { TOGGLE_ORCHESTRATION_BOARD_EVENT } from '@/components/orchestration-board/orchestration-board-events'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'

export function OrchestrationBoardRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.components.status.bar.StatusBar.orchestrationBoard', 'Orchestration Board')
  const shortcut = useOptionalShortcutLabel('orchestrationBoard.toggle')
  return (
    <RailItem tooltip={shortcut ? `${label} (${shortcut})` : label}>
      <AppRailButton
        itemId="orchestrationBoard"
        icon={
          <LayoutGrid
            size={APP_RAIL_ICON_SIZE}
            strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
            aria-hidden
          />
        }
        label={label}
        tabStop={tabStop}
        onClick={() => window.dispatchEvent(new CustomEvent(TOGGLE_ORCHESTRATION_BOARD_EVENT))}
      />
    </RailItem>
  )
}
