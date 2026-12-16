import { toast } from 'sonner'
import type {
  RequirementItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { dismissMergeSuggestionInState } from '../../../../shared/orchestration-board/orchestration-merge-advisor'
import { ArchiveVaultDialog } from './ArchiveVaultDialog'
import { ExternalWaitDialog } from './ExternalWaitDialog'
import { FeishuSettingsDialog } from './FeishuSettingsDialog'
import { MergeSuggestionsDialog } from './MergeSuggestionsDialog'
import { RequirementLifecycleDialog } from './RequirementLifecycleDialog'
import type { useOrchestrationBoardController } from './use-orchestration-board-controller'

type BoardCtrl = ReturnType<typeof useOrchestrationBoardController>

type OrchestrationBoardSecondaryDialogsProps = {
  ctrl: BoardCtrl
  archiveOpen: boolean
  onCloseArchive: () => void
  managingRequirement: RequirementItem | null
  onCloseManagingRequirement: () => void
  waitsOpen: boolean
  bindingWaitSubtask: SubtaskItem | null
  onCloseWaits: () => void
  onClearBindingWait: () => void
  settingsOpen: boolean
  onCloseSettings: () => void
  mergeAdvisorOpen: boolean
  onCloseMergeAdvisor: () => void
}

export function OrchestrationBoardSecondaryDialogs({
  ctrl,
  archiveOpen,
  onCloseArchive,
  managingRequirement,
  onCloseManagingRequirement,
  waitsOpen,
  bindingWaitSubtask,
  onCloseWaits,
  onClearBindingWait,
  settingsOpen,
  onCloseSettings,
  mergeAdvisorOpen,
  onCloseMergeAdvisor
}: OrchestrationBoardSecondaryDialogsProps): React.JSX.Element {
  return (
    <>
      <ArchiveVaultDialog
        open={archiveOpen}
        entries={ctrl.state.archive}
        onClose={onCloseArchive}
        onRestore={ctrl.restoreArchive}
      />
      <RequirementLifecycleDialog
        requirement={managingRequirement}
        allRequirements={ctrl.state.requirements}
        onClose={onCloseManagingRequirement}
        onArchiveOrDelete={ctrl.archiveOrDeleteRequirement}
        onMerge={ctrl.mergeRequirementsWorkspace}
      />
      <ExternalWaitDialog
        open={waitsOpen}
        waits={ctrl.state.externalWaits}
        scripts={ctrl.state.probeScripts}
        subtasks={ctrl.state.subtasks}
        bindingSubtask={bindingWaitSubtask}
        onClose={onCloseWaits}
        onBindWait={async ({
          subtask,
          title,
          scriptId,
          customCommand,
          wakePrompt,
          intervalSec
        }) => {
          await ctrl.bindExternalWait({
            subtask,
            title,
            scriptId,
            customCommand,
            wakePrompt,
            intervalSec
          })
          onClearBindingWait()
        }}
        onRunProbe={async (waitId) => {
          const next = await window.api.orchestrationBoard.runProbe(waitId)
          await ctrl.commit(next)
          toast.info('已执行 0-Token 探针检测')
        }}
        onWakeWait={async (waitId) => {
          const next = await window.api.orchestrationBoard.wakeWait(waitId)
          await ctrl.commit(next)
          toast.success('已唤醒关联小任务')
        }}
        onRemoveWait={ctrl.removeExternalWait}
        onAddScript={async (script) => {
          await ctrl.addProbeScript(script)
          toast.success('已沉淀至 0-Token 脚本库')
        }}
      />
      <FeishuSettingsDialog
        open={settingsOpen}
        state={ctrl.state}
        onClose={onCloseSettings}
        onCommitState={ctrl.commit}
      />
      <MergeSuggestionsDialog
        open={mergeAdvisorOpen}
        state={ctrl.state}
        activeRequirementId={ctrl.activeRequirement?.id ?? null}
        onClose={onCloseMergeAdvisor}
        onScanNow={async () => {
          const res = await window.api.orchestrationBoard.runMergeAdvisorScan(true)
          void (res.suggestionCount > 0
            ? toast.success(`巡检完成，发现 ${res.suggestionCount} 组可合并任务`)
            : toast.info('巡检完成，暂未发现需要合并的小任务或大任务'))
        }}
        onAcceptSubtaskMerge={async (input) => {
          await ctrl.mergeSubtasks(input)
        }}
        onAcceptBigTaskMerge={async (input) => {
          await ctrl.mergeBigTasks(input)
        }}
        onDismiss={async (pairKey) => {
          await ctrl.mutate((prev) => dismissMergeSuggestionInState(prev, pairKey))
          toast.info('已忽略该合并建议，后续不再重复推荐')
        }}
      />
    </>
  )
}
