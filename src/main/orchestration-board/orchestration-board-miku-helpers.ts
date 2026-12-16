import { join } from 'node:path'
import { DEFAULT_ENGINE } from '../../shared/orchestration-board/orchestration-board-defaults'
import { assembleSubtaskLaunchPrompt } from '../../shared/orchestration-board/orchestration-board-prompt'
import type {
  BigTaskItem,
  BigTaskTopology,
  EngineSelection,
  GumiPreTriageHint,
  OrchestrationBoardState,
  RequirementItem,
  RichAttachment,
  SessionSlot,
  SubtaskItem
} from '../../shared/orchestration-board/orchestration-board-types'
import { formatAvailableEngineCatalogHint } from '../../shared/orchestration-board/orchestration-engine-resolver'
import {
  buildRoutingProfile,
  normalizeRoutingCompact
} from '../../shared/orchestration-board/orchestration-routing-profile'
import { recallTopRoutingCandidates } from '../../shared/orchestration-board/orchestration-routing-recall'
import type { DispatchToMikuInput, MikuDispatcherDeps } from './orchestration-board-miku'

function formatAttachmentsSection(attachments: readonly RichAttachment[]): string {
  return attachments.length === 0
    ? ''
    : `附件：\n${attachments.map((att) => (att.path ? `- ${att.name}: ${att.path}` : `- ${att.name}`)).join('\n')}`
}

export function buildMikuTriagePrompt(input: {
  title: string
  body: string
  attachments: readonly RichAttachment[]
  stagingCardId: string
  mikuRoutesDir: string
  state: OrchestrationBoardState
  gumiHint?: GumiPreTriageHint | null
}): string {
  const reqLines = input.state.requirements.map((req) => {
    const bts = input.state.bigTasks
      .filter((bt) => bt.requirementId === req.id)
      .sort((a, b) => a.order - b.order)
      .map((bt) => {
        const count = input.state.subtasks.filter((s) => s.bigTaskId === bt.id).length
        const emptyTag = bt.title === '主链路开发' && count === 0 ? ',空占位' : ''
        return `${bt.title}[id=${bt.id},subs=${count}${emptyTag}]`
      })
    return `- ${req.name}[id=${req.id}] (分支: ${req.branch ?? '-'}, 大任务 ${bts.length}/10: ${bts.join('、') || '无'})`
  })
  const topSubs = recallTopRoutingCandidates(
    input.state,
    { title: input.title, body: input.body },
    8
  ).map(
    (c) =>
      `- #${c.subtask.seq}[subId=${c.subtask.id}] (${c.requirementName}/${c.bigTaskTitle}) ${c.subtask.title}`
  )
  const routeFilePath = join(input.mikuRoutesDir, `${input.stagingCardId}.json`)
  const gumiRef = input.gumiHint
    ? `- GUMI 预分流参考：建议需求「${input.gumiHint.requirementName}」[id=${input.gumiHint.requirementId}]（${input.gumiHint.reason}）${input.gumiHint.summary ? `；摘要：${input.gumiHint.summary}` : ''}`
    : null
  const engineCatalog = formatAvailableEngineCatalogHint(input.state)
  return [
    `[编排看板直派 · 仅做归属分配（禁止出方案/建工单）]`,
    `严格遵守纯调度路由器纪律：按三层边界判断归属「已有小任务 / 已有大任务下新建小任务 / 新建主题大任务+首期小任务 / 临时问答」，严禁提出优化思路或设计方案、严禁阅读业务仓库源码、严禁创建 bot item（工作项）！`,
    `大任务划分准则：大任务=共享热对话上下文与独立并行泳道（单需求最多约 10 个）。若与现有大任务属同一模块/工作流则归入已有大任务；若跨子领域（硬塞会污染热对话或无意义排队）或当前仅有空占位「主链路开发」，请果断使用 create_big_task 新建清晰主题大任务（<=12字）。`,
    `- 标题：${input.title}`,
    ...(gumiRef ? [gumiRef] : []),
    ...(input.body.trim() ? [`- 内容：\n${input.body.trim()}`] : []),
    ...(input.attachments.length > 0 ? [formatAttachmentsSection(input.attachments)] : []),
    `可选需求与大任务清单：\n${reqLines.join('\n') || '- 暂无已绑定需求工作区'}`,
    ...(engineCatalog
      ? [`可选执行引擎与模型（若用户指定模型须带 engine 字段）：\n${engineCatalog}`]
      : []),
    ...(topSubs.length > 0 ? [`相关未关闭小任务：\n${topSubs.join('\n')}`] : []),
    `执行规则：\n1. 向 \`${routeFilePath}\` 写入 JSON（若用户明确指定了 Agent/模型/思考深度，务必附加 \`"engine":{"agent":"codex","model":"<精确模型ID>","effort":"high"}\`）：\n- 归入已有小任务：\`{"stagingCardId":"${input.stagingCardId}","action":"append_subtask","targetSubtaskId":"<subId>","reason":"一句话依据"}\`\n- 已有大任务下新建小任务：\`{"stagingCardId":"${input.stagingCardId}","action":"create_subtask","requirementId":"<reqId>","bigTaskId":"<btId>","title":"<=22字规范短标题","domainTags":["标签1","标签2"],"reason":"一句话依据"}\`\n- 新建主题大任务并建首期小任务：\`{"stagingCardId":"${input.stagingCardId}","action":"create_big_task","requirementId":"<reqId>","newBigTaskTitle":"<=12字大任务主题","newBigTaskTopology":"dag","title":"<=22字首期小任务标题","domainTags":["标签1","标签2"],"reason":"一句话依据"}\`\n- 临时问答/测试：\`{"stagingCardId":"${input.stagingCardId}","action":"ephemeral_query","requirementId":"<reqId>","bigTaskId":"<btId>","title":"简短标题","reason":"一句话依据"}\`\n然后只用 1 句话回复主人结果。\n2. 实在无法判断归属时，仅用 1 句话询问主人归属哪个需求。`
  ].join('\n\n')
}

const MAX_AUTO_BIG_TASKS_PER_REQUIREMENT = 10

const makePersistentSlot = (
  now: number,
  index: number,
  engine: EngineSelection = DEFAULT_ENGINE
): SessionSlot => ({
  id: `slot-${now.toString(36)}-${index}`,
  label: '主对话 #1',
  kind: 'persistent',
  busySubtaskId: null,
  sessionId: null,
  tabId: null,
  engine,
  lastUsedAt: now
})

/** Create a dedicated BigTask track (or upgrade an empty `主链路开发` placeholder in place). */
export function createOrAdoptBigTaskForRequirement(
  state: OrchestrationBoardState,
  input: {
    requirementId: string
    title: string
    topology?: BigTaskTopology | null
    domainTags?: readonly string[]
    defaultEngine?: EngineSelection | null
    now: number
  }
): { state: OrchestrationBoardState; bigTask: BigTaskItem; created: boolean } {
  const cleanTitle = input.title.trim().slice(0, 18) || '专项开发'
  const topology: BigTaskTopology = input.topology ?? 'dag'
  const reqBts = state.bigTasks
    .filter((bt) => bt.requirementId === input.requirementId)
    .sort((a, b) => a.order - b.order)
  const normTitle = normalizeRoutingCompact(cleanTitle)
  const existingSame = reqBts.find((bt) => normalizeRoutingCompact(bt.title) === normTitle)
  if (existingSame) {
    return { state, bigTask: existingSame, created: false }
  }
  const emptyPlaceholder =
    reqBts.length === 1 &&
    reqBts[0]?.title === '主链路开发' &&
    !state.subtasks.some((sub) => sub.bigTaskId === reqBts[0]?.id) &&
    reqBts[0].slots.every((slot) => !slot.sessionId && !slot.busySubtaskId)
      ? reqBts[0]
      : null
  const routingProfile = buildRoutingProfile({
    title: cleanTitle,
    notes: '',
    extraDomainTags: input.domainTags,
    now: input.now
  })
  const engine = input.defaultEngine ?? DEFAULT_ENGINE
  if (emptyPlaceholder) {
    const upgraded: BigTaskItem = {
      ...emptyPlaceholder,
      title: cleanTitle,
      topology,
      defaultEngine: engine,
      slots: emptyPlaceholder.slots.map((slot) => ({ ...slot, engine })),
      routingProfile,
      updatedAt: input.now
    }
    return {
      state: {
        ...state,
        bigTasks: state.bigTasks.map((bt) => (bt.id === upgraded.id ? upgraded : bt))
      },
      bigTask: upgraded,
      created: true
    }
  }
  if (reqBts.length >= MAX_AUTO_BIG_TASKS_PER_REQUIREMENT) {
    return { state, bigTask: reqBts[0]!, created: false }
  }
  const created: BigTaskItem = {
    id: `bt-${input.now.toString(36)}-${reqBts.length}`,
    requirementId: input.requirementId,
    title: cleanTitle,
    topology,
    defaultEngine: engine,
    slots: [makePersistentSlot(input.now, reqBts.length + 1, engine)],
    pinnedFacts: [],
    routingProfile,
    order: reqBts.length,
    createdAt: input.now,
    updatedAt: input.now
  }
  return {
    state: { ...state, bigTasks: [...state.bigTasks, created] },
    bigTask: created,
    created: true
  }
}

export function ensureBigTaskForRequirement(
  state: OrchestrationBoardState,
  requirementId: string,
  preferredBigTaskId: string | null,
  now: number,
  defaultEngine?: EngineSelection | null
): { state: OrchestrationBoardState; bigTask: BigTaskItem } {
  const found =
    (preferredBigTaskId
      ? state.bigTasks.find(
          (bt) => bt.id === preferredBigTaskId && bt.requirementId === requirementId
        )
      : undefined) ??
    state.bigTasks
      .filter((bt) => bt.requirementId === requirementId)
      .sort((a, b) => a.order - b.order)[0]
  if (found) {
    return { state, bigTask: found }
  }
  const order = state.bigTasks.filter((bt) => bt.requirementId === requirementId).length
  const engine = defaultEngine ?? DEFAULT_ENGINE
  const created: BigTaskItem = {
    id: `bt-${now.toString(36)}-${order}`,
    requirementId,
    title: '主链路开发',
    topology: 'dag',
    defaultEngine: engine,
    slots: [makePersistentSlot(now, 1, engine)],
    pinnedFacts: [],
    order,
    createdAt: now,
    updatedAt: now
  }
  return { state: { ...state, bigTasks: [...state.bigTasks, created] }, bigTask: created }
}

export async function deliverSubtaskStateAndPrompt(args: {
  deps: MikuDispatcherDeps
  input: DispatchToMikuInput
  cleanedState: OrchestrationBoardState
  requirement: RequirementItem
  bigTask: BigTaskItem
  subtask: SubtaskItem
  reusedSlot: SessionSlot | null
  extraNote?: string
  isFollowUpAppend?: boolean
}): Promise<boolean> {
  const saved = await args.deps.replaceState(args.cleanedState)
  let deliveredInMain = false
  if (args.reusedSlot) {
    const activeRun =
      args.subtask.runs.find((r) => r.id === args.subtask.activeRunId) ??
      args.subtask.runs.at(-1) ??
      null
    const targetSessionId = activeRun?.sessionId ?? null
    if (targetSessionId) {
      const sameSessionAlreadyHasTask =
        Boolean(args.isFollowUpAppend) &&
        args.subtask.runs.filter((run) => run.sessionId === targetSessionId).length > 1
      const prompt =
        sameSessionAlreadyHasTask && args.extraNote?.trim()
          ? `[任务 #${args.subtask.seq} 追加指令]\n${args.extraNote.trim()}`
          : assembleSubtaskLaunchPrompt({
              state: args.cleanedState,
              requirement: args.requirement,
              bigTask: args.bigTask,
              subtask: args.subtask,
              extraNote: args.extraNote
            })
      const sent = await args.deps.sendToExistingSession({
        sessionId: targetSessionId,
        prompt,
        attachments: sameSessionAlreadyHasTask ? args.input.attachments : args.subtask.attachments
      })
      deliveredInMain = sent.ok
      if (!sent.ok) {
        // Clear stale closed-session binding so the renderer opens a fresh visible tab immediately.
        const sid = args.reusedSlot.id
        const subId = args.subtask.id
        const latest = await args.deps.getState()
        const activeId = saved.subtasks.find((sub) => sub.id === subId)?.activeRunId
        if (
          !activeId ||
          !latest.subtasks.some(
            (sub) => sub.id === subId && sub.activeRunId === activeId && sub.status === 'running'
          )
        ) {
          return false
        }
        const clearedState: OrchestrationBoardState = {
          ...latest,
          bigTasks: latest.bigTasks.map((bt) =>
            bt.id !== args.bigTask.id
              ? bt
              : {
                  ...bt,
                  slots: bt.slots.map((s) =>
                    s.id === sid && s.busySubtaskId === subId
                      ? { ...s, sessionId: null, tabId: null }
                      : s
                  )
                }
          ),
          subtasks: latest.subtasks.map((sub) =>
            sub.id !== subId
              ? sub
              : {
                  ...sub,
                  runs: sub.runs.map((r) =>
                    r.id === sub.activeRunId ? { ...r, sessionId: null, tabId: null } : r
                  )
                }
          )
        }
        await args.deps.replaceState(clearedState)
      }
    }
    if (!deliveredInMain && args.input.emitLaunchEvent !== false) {
      args.deps.emitLaunchSubtask(args.subtask.id)
    }
  }
  return deliveredInMain
}

export function stripStagingCard(
  state: OrchestrationBoardState,
  stagingCardId?: string | null
): OrchestrationBoardState {
  if (!stagingCardId) {
    return state
  }
  return { ...state, stagingCards: state.stagingCards.filter((c) => c.id !== stagingCardId) }
}
