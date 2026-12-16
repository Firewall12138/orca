import { defineFixture } from '../../component-fixtures/component-fixture'
import { FeishuSettingsDialog } from './FeishuSettingsDialog'
import { GlobalInboxDock } from './GlobalInboxDock'
import { OrchestrationBoardFloatingTrigger } from './OrchestrationBoardFloatingTrigger'
import { buildOrchestrationFixtureState } from './orchestration-workbench-fixture-data'
import { buildRelayQueueFixture } from './relay-queue-fixture-data'
import { OrchestrationWorkbenchPanel } from './OrchestrationWorkbenchPanel'
import { SubtaskInspectorDialog } from './SubtaskInspectorDialog'

const noopAsync = async () => undefined
const noop = () => undefined

function renderBoardShell(
  inboxOpen: boolean,
  maximized = false,
  selectedBigTaskId: string | null = null,
  state = buildOrchestrationFixtureState()
): React.JSX.Element {
  return (
    <div className="relative h-[820px] w-full bg-shell-frame">
      <OrchestrationBoardFloatingTrigger open attentionCount={2} onToggle={noop} />
      <OrchestrationWorkbenchPanel
        open
        state={state}
        activeRequirement={state.requirements[0]}
        selectedBigTaskId={selectedBigTaskId}
        unlinkedCards={[]}
        maximized={maximized}
        onToggleMaximized={noop}
        onClose={noop}
        onViewModeChange={noop}
        onSelectRequirement={noop}
        onCreateRequirement={noopAsync}
        onRenameRequirement={noopAsync}
        onCreateBigTask={noopAsync}
        onSelectBigTask={noop}
        onUpdateBigTaskDetails={noopAsync}
        onQuickAddSubtask={noop}
        onSelectSubtask={noop}
        onOpenSession={noop}
        activities={new Map([['st-2', '正在核对召回过滤条件与测试结果']])}
        onQueueAfterSubtask={noop}
        onCompleteSubtask={noopAsync}
        onStartSubtask={noop}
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

export const relayQueue = defineFixture({
  width: 1400,
  render: () => renderBoardShell(false, false, null, buildRelayQueueFixture()),
  interact: (frame) => {
    frame
      .querySelector<HTMLButtonElement>('[data-subtask-id="st-2"] button[aria-label^="展开"]')
      ?.click()
  }
})

export const bigTaskDetail = defineFixture({
  width: 1400,
  render: () => renderBoardShell(false, false, 'bt-erd')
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
          bigTaskTitle={state.bigTasks[0].title}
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
