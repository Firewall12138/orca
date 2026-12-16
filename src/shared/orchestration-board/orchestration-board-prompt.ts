import type {
  BigTaskItem,
  OrchestrationBoardState,
  RequirementItem,
  SubtaskItem
} from './orchestration-board-types'

export function assembleSubtaskLaunchPrompt(input: {
  state: OrchestrationBoardState
  requirement: RequirementItem | null
  bigTask: BigTaskItem
  subtask: SubtaskItem
  handoffAnchor?: string
  extraNote?: string
  continuingSession?: boolean
}): string {
  const { state, requirement, bigTask, subtask } = input
  const active = subtask.runs.find((run) => run.id === subtask.activeRunId)
  const instruction = active?.instruction
  if (instruction && input.continuingSession) {
    return [
      `[任务 #${subtask.seq} · 接力 ${instruction.id}] ${instruction.title}`,
      instruction.text !== instruction.title ? instruction.text : '',
      ...instruction.attachments.map((att) => `- ${att.name}: ${att.path ?? '见附件'}`),
      input.extraNote?.trim()
    ]
      .filter(Boolean)
      .join('\n\n')
  }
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
    sections.push(
      `${instruction ? '原任务背景（不要重复执行）' : '任务上下文'}：\n${subtask.notes.trim()}`
    )
  }
  if (instruction) {
    const previous = subtask.runs.findLast((run) => run.id !== active?.id && run.resultPreview)
    if (previous) {
      sections.push(`上一轮记录（仅供参考）：\n${previous.resultPreview}`)
    }
    sections.push(`本轮接力 ${instruction.id}：${instruction.title}\n${instruction.text}`)
  }
  if (input.extraNote?.trim()) {
    sections.push(`补充说明：\n${input.extraNote.trim()}`)
  }
  const attachments = instruction?.attachments ?? subtask.attachments
  if (attachments.length > 0) {
    const files = attachments
      .map((att) => (att.path ? `- ${att.name}: ${att.path}` : `- ${att.name}`))
      .join('\n')
    sections.push(`附件清单：\n${files}`)
  }
  if (allRedlines.length > 0) {
    sections.push(`安全红线：\n${allRedlines.map((line) => `- ${line}`).join('\n')}`)
  }
  return sections.join('\n\n')
}
