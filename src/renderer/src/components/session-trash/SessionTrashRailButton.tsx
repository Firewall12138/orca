import { Trash2 } from 'lucide-react'
import React from 'react'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from '../app-rail/AppRailButton'
import { OPEN_SESSION_TRASH_EVENT } from './session-trash-events'

/** Standalone Orca Recycle Bin entry for recovering deleted conversations and closed cards. */
export function SessionTrashRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  return (
    <RailItem tooltip="回收站（恢复误删对话与卡片）">
      <AppRailButton
        itemId="sessionTrash"
        icon={
          <Trash2 size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
        }
        label="回收站"
        tabStop={tabStop}
        onClick={() => window.dispatchEvent(new CustomEvent(OPEN_SESSION_TRASH_EVENT))}
      />
    </RailItem>
  )
}
