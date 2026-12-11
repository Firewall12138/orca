import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem
} from '../../../../shared/orchestration-board/orchestration-board-types'

export const TOGGLE_ORCHESTRATION_BOARD_EVENT = 'orca:toggle-orchestration-board'
export const OPEN_ORCHESTRATION_INBOX_EVENT = 'orca:open-orchestration-inbox'

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
}

export function isOrchestrationBoardShortcut(event: KeyboardEvent): boolean {
  const mod = isMacPlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k'
}

export function assembleSubtaskLaunchPrompt(input: {
  state: OrchestrationBoardState
  requirement: RequirementItem | null
  bigTask: BigTaskItem
  subtask: SubtaskItem
  handoffAnchor?: string
  extraNote?: string
}): string {
  const { state, requirement, bigTask, subtask } = input
  const repoRedlines = requirement?.worktreePath
    ? (state.redlines.repoByPath[requirement.worktreePath] ?? [])
    : []
  const allRedlines = [
    ...state.redlines.global,
    ...repoRedlines,
    ...(requirement?.constraints ?? [])
  ]
  const sections: string[] = [
    `[任务 #${subtask.seq}] ${subtask.title}`,
    `所属需求：${requirement?.name ?? '当前工作区'} / 大任务：${bigTask.title}`
  ]
  if (bigTask.pinnedFacts.length > 0) {
    sections.push(`大任务置顶事实：\n${bigTask.pinnedFacts.map((f) => `- ${f}`).join('\n')}`)
  }
  if (input.handoffAnchor) {
    sections.push(
      `跨 Agent 记忆交接锚点：${input.handoffAnchor}（请优先查阅当前分支 Basic Memory L2 唯一笔记继续推进）`
    )
  }
  if (subtask.notes.trim()) {
    sections.push(`任务上下文：\n${subtask.notes.trim()}`)
  }
  if (input.extraNote?.trim()) {
    sections.push(`补充说明：\n${input.extraNote.trim()}`)
  }
  if (subtask.attachments.length > 0) {
    const files = subtask.attachments
      .map((att) => (att.path ? `- ${att.name}: ${att.path}` : `- ${att.name}`))
      .join('\n')
    sections.push(`附件清单：\n${files}`)
  }
  if (allRedlines.length > 0) {
    sections.push(`安全红线：\n${allRedlines.map((line) => `- ${line}`).join('\n')}`)
  }
  return sections.join('\n\n')
}
