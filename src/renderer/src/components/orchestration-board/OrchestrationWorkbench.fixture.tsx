import { defineFixture } from '../../component-fixtures/component-fixture'
import { FeishuSettingsDialog } from './FeishuSettingsDialog'
import { GlobalInboxDock } from './GlobalInboxDock'
import { OrchestrationBoardFloatingTrigger } from './OrchestrationBoardFloatingTrigger'
import { buildOrchestrationFixtureState } from './orchestration-workbench-fixture-data'
import { OrchestrationWorkbenchPanel } from './OrchestrationWorkbenchPanel'
import { SubtaskInspectorDialog } from './SubtaskInspectorDialog'

const noopAsync = async () => undefined
const noop = () => undefined

function renderBoardShell(inboxOpen: boolean, maximized = false): React.JSX.Element {
  const state = buildOrchestrationFixtureState()
  return (
    <div className="relative h-[820px] w-full bg-shell-frame">
      <OrchestrationBoardFloatingTrigger open attentionCount={2} onToggle={noop} />
      <OrchestrationWorkbenchPanel
        open
        state={state}
        activeRequirement={state.requirements[0]}
        unlinkedCards={[]}
        maximized={maximized}
        onToggleMaximized={noop}
        onClose={noop}
        onViewModeChange={noop}
        onSelectRequirement={noop}
        onCreateRequirement={noopAsync}
        onRenameRequirement={noopAsync}
        onCreateBigTask={noopAsync}
        onRenameBigTask={noop}
        onQuickAddSubtask={noop}
        onSelectSubtask={noop}
        onOpenSession={noop}
        onCompleteSubtask={noopAsync}
        onTriggerUrgent={noop}
        onMoveSubtaskToColumn={noop}
        onDropBigTask={noop}
        onDropSubtaskOnBigTask={noop}
        onDropSubtaskOnSubtask={noop}
        onDropStagingOnBigTask={noop}
        onDropStagingOnSubtask={noop}
        onDropSubtaskOnTrash={noop}
        onAdoptUnlinkedCard={noopAsync}
        onOpenWaits={noop}
        onOpenArchive={noop}
        onOpenSettings={noop}
        onToggleInbox={noop}
      />
      <GlobalInboxDock
        open={inboxOpen}
        onOpenChange={noop}
        state={state}
        onAddCard={noopAsync}
        onDispatchTextToMiku={noopAsync}
        onAssignCard={noopAsync}
        onAcceptAllRecognized={noopAsync}
        onDropCardOnMiku={noop}
        onDropCardOnCard={noop}
        onCreateReqFromCard={noopAsync}
        onDeleteCard={noopAsync}
        onToggleOutsideCapture={noopAsync}
      />
    </div>
  )
}

export const workbenchBoard = defineFixture({
  width: 1400,
  render: () => renderBoardShell(false)
})

export const inboxDockOpen = defineFixture({
  width: 1400,
  render: () => renderBoardShell(true)
})

export const inspectorDialog = defineFixture({
  width: 960,
  render: () => {
    const state = buildOrchestrationFixtureState()
    return (
      <div className="h-[680px] w-full bg-shell-frame">
        <SubtaskInspectorDialog
          subtask={state.subtasks[1]}
          bigTaskTitle="方案与 IDL 演进"
          catalog={state.agentCatalog}
          onClose={noop}
          onSave={noopAsync}
          onOpenSession={noop}
          onComplete={noopAsync}
          onRequestUrgent={noop}
          onBindExternalWait={noop}
        />
      </div>
    )
  }
})

export const feishuSettings = defineFixture({
  width: 960,
  render: () => {
    const state = buildOrchestrationFixtureState()
    return (
      <div className="h-[680px] w-full bg-shell-frame">
        <FeishuSettingsDialog open state={state} onClose={noop} onCommitState={noopAsync} />
      </div>
    )
  }
})
