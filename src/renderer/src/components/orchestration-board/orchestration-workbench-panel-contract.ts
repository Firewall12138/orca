import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem,
  SubtaskStatus
} from '../../../../shared/orchestration-board/orchestration-board-types'
import type { BigTaskDetailsPatch } from './orchestration-board-bigtask-actions'
export type OrchestrationWorkbenchPanelProps = {
  open: boolean
  state: OrchestrationBoardState
  activeRequirement: RequirementItem | null
  selectedBigTaskId: string | null
  unlinkedCards: readonly DashboardCard[]
  maximized: boolean
  elevated?: boolean
  onFocusSurface?: () => void
  onToggleMaximized: () => void
  onClose: () => void
  onViewModeChange: (mode: 'focus' | 'requirement') => void
  onAutoAdvanceQueueChange?: (enabled: boolean) => void
  onSelectRequirement: (requirementId: string) => void
  onCreateRequirement: (input: { name?: string; rawContext?: string }) => Promise<void>
  onRenameRequirement: (requirementId: string, name: string) => Promise<void>
  onManageRequirement?: (requirement: RequirementItem) => void
  onCreateBigTask: (requirementId: string, title: string) => Promise<void>
  onSelectBigTask: (bigTaskId: string | null) => void
  onUpdateBigTaskDetails: (bigTaskId: string, patch: BigTaskDetailsPatch) => Promise<void>
  onQuickAddSubtask: (bigTask: BigTaskItem) => void
  onSelectSubtask: (subtask: SubtaskItem) => void
  onOpenSession: (subtask: SubtaskItem) => void
  activities?: ReadonlyMap<string, string>
  onCompleteSubtask: (subtaskId: string) => Promise<void>
  onStartSubtask: (subtask: SubtaskItem) => void
  onTriggerUrgent: (subtask: SubtaskItem, instructionId?: string) => void
  onQueueAfterSubtask?: (anchor: SubtaskItem) => void
  onMoveSubtaskToColumn: (subtaskId: string, bigTaskId: string, status: SubtaskStatus) => void
  onDropBigTask: (
    sourceBigTaskId: string,
    targetBigTaskId: string,
    zone: 'before' | 'merge' | 'after'
  ) => void
  onDropSubtaskOnBigTask: (subtaskId: string, targetBigTask: BigTaskItem) => void
  onDropSubtaskOnSubtask: (sourceSubtaskId: string, targetSubtask: SubtaskItem) => void
  onDropStagingOnBigTask: (stagingCardId: string, targetBigTask: BigTaskItem) => void
  onDropStagingOnSubtask: (stagingCardId: string, targetSubtask: SubtaskItem) => void
  onDropSubtaskOnTrash: (subtaskId: string) => void
  onAdoptUnlinkedCard: (card: DashboardCard, bigTaskId: string) => Promise<void>
  onOpenMergeSuggestions?: () => void
  onOpenWaits: () => void
  onOpenArchive: () => void
  onOpenSettings: () => void
  onToggleInbox: () => void
}
