import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import { buildRoutingProfile } from '../../shared/orchestration-board/orchestration-routing-profile'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readGumiMemoryHints } from './orchestration-board-gumi-memory'
import {
  recordGumiLabelRefinementActivity,
  rememberAutoRefinedTitle
} from './orchestration-board-gumi-naming'
import {
  buildTaskLabelRefinePrompt,
  parseTaskLabelRefineJson,
  TASK_LABEL_REFINE_SCHEMA,
  type TaskLabelRefineParsed,
  type TaskLabelRefineRequest,
  type TaskLabelRefineResult
} from './orchestration-board-label-refiner-prompt'
import { pickStagingClassifierModels } from './orchestration-board-staging-classify-llm'
import { orchestrationBoardStore } from './orchestration-board-store'
import { invokeTetoCli, pickTetoFastCompressModels } from './orchestration-board-teto-cli'

export {
  buildTaskLabelRefinePrompt,
  parseTaskLabelRefineJson,
  TASK_LABEL_REFINE_SCHEMA,
  type TaskLabelRefineParsed,
  type TaskLabelRefineRequest,
  type TaskLabelRefineResult
} from './orchestration-board-label-refiner-prompt'

const LABEL_REFINE_TIMEOUT_MS = 12_000

function pickLabelRefineModels(state: OrchestrationBoardState) {
  const out: { cli: 'traecli' | 'codex'; model: string }[] = []
  for (const item of [
    ...pickStagingClassifierModels(state),
    ...pickTetoFastCompressModels(state)
  ]) {
    if (!out.some((existing) => existing.cli === item.cli && existing.model === item.model)) {
      out.push(item)
    }
  }
  return out.slice(0, 2)
}

export async function runTaskLabelRefinement(
  request: TaskLabelRefineRequest,
  options?: {
    runtime?: OrcaRuntimeService
    homeDir?: string
    gumiMemoryHints?: readonly string[]
    getState?: () => Promise<OrchestrationBoardState>
    mutate?: (
      updater: (prev: OrchestrationBoardState) => OrchestrationBoardState
    ) => Promise<OrchestrationBoardState>
    runLlm?: (prompt: string) => Promise<string | null>
    timeoutMs?: number
  }
): Promise<TaskLabelRefineResult> {
  const getState = options?.getState ?? (() => orchestrationBoardStore.getState())
  const mutate = options?.mutate ?? ((u) => orchestrationBoardStore.mutate(u))
  const state = await getState()
  const bigTask = state.bigTasks.find((bt) => bt.id === request.bigTaskId)
  if (!bigTask) {
    return { ok: false, updatedSubtask: false, updatedBigTask: false }
  }
  const targetSub = request.subtaskId
    ? (state.subtasks.find((s) => s.id === request.subtaskId) ?? null)
    : null
  if (request.mode === 'subtask_and_big_task' && !targetSub) {
    return { ok: false, updatedSubtask: false, updatedBigTask: false }
  }
  const reqName = state.requirements.find((r) => r.id === bigTask.requirementId)?.name ?? '当前需求'
  const subtasksInBigTask = state.subtasks.filter((s) => s.bigTaskId === bigTask.id)
  const snapshotSubTitle = targetSub?.title ?? ''
  const snapshotBtTitle = bigTask.title

  const shouldPersistMemory = !options?.runLlm || Boolean(options?.runtime || options?.homeDir)
  const memoryHints =
    options?.gumiMemoryHints ??
    (shouldPersistMemory
      ? await readGumiMemoryHints({ runtime: options?.runtime, homeDir: options?.homeDir })
      : [])

  const prompt = buildTaskLabelRefinePrompt({
    mode: request.mode,
    requirementName: reqName,
    bigTask,
    subtasksInBigTask,
    targetSubtask: targetSub,
    newInstruction: request.newInstruction,
    gumiMemoryHints: memoryHints
  })

  let parsed: TaskLabelRefineParsed | null = null
  if (options?.runLlm) {
    const raw = await options.runLlm(prompt).catch(() => null)
    parsed = raw ? parseTaskLabelRefineJson(raw) : null
  } else {
    const timeoutMs = options?.timeoutMs ?? LABEL_REFINE_TIMEOUT_MS
    for (const candidate of pickLabelRefineModels(state)) {
      const res = await invokeTetoCli({
        ...candidate,
        schema: TASK_LABEL_REFINE_SCHEMA,
        prompt,
        timeoutMs
      })
      if (res.ok) {
        parsed = parseTaskLabelRefineJson(res.raw)
        if (parsed) {
          break
        }
      }
    }
  }

  if (!parsed) {
    return { ok: false, updatedSubtask: false, updatedBigTask: false }
  }

  let updatedSubtask = false
  let updatedBigTask = false
  const now = Date.now()

  await mutate((prev) => {
    let nextBigTasks = prev.bigTasks
    let nextSubtasks = prev.subtasks
    const liveBt = prev.bigTasks.find((bt) => bt.id === request.bigTaskId)
    if (
      liveBt &&
      parsed!.shouldUpdateBigTaskTitle &&
      parsed!.bigTaskTitle.length >= 2 &&
      liveBt.title === snapshotBtTitle &&
      parsed!.bigTaskTitle !== liveBt.title
    ) {
      updatedBigTask = true
      nextBigTasks = prev.bigTasks.map((bt) =>
        bt.id === liveBt.id ? { ...bt, title: parsed!.bigTaskTitle, updatedAt: now } : bt
      )
    }

    const liveSub =
      request.mode === 'subtask_and_big_task' && request.subtaskId
        ? prev.subtasks.find((s) => s.id === request.subtaskId)
        : null
    if (liveSub && (parsed!.subtaskTitle.length >= 2 || parsed!.subtaskSummary.length >= 4)) {
      const nextTitle =
        parsed!.subtaskTitle.length >= 2 && liveSub.title === snapshotSubTitle
          ? parsed!.subtaskTitle
          : liveSub.title
      const nextProfile = buildRoutingProfile({
        title: nextTitle,
        notes: liveSub.notes,
        diffStat: liveSub.diffStat,
        existing: liveSub.routingProfile,
        extraDomainTags: parsed!.domainTags,
        scopeSummary: parsed!.subtaskSummary || liveSub.routingProfile?.scopeSummary,
        intentKind: liveSub.ephemeral ? 'ephemeral' : undefined,
        now
      })
      if (
        nextTitle !== liveSub.title ||
        nextProfile.scopeSummary !== liveSub.routingProfile?.scopeSummary
      ) {
        updatedSubtask = true
        nextSubtasks = prev.subtasks.map((s) =>
          s.id === liveSub.id
            ? { ...s, title: nextTitle, routingProfile: nextProfile, updatedAt: now }
            : s
        )
      }
    }
    if (!updatedSubtask && !updatedBigTask) {
      return prev
    }
    return { ...prev, bigTasks: nextBigTasks, subtasks: nextSubtasks }
  })

  if (updatedSubtask && targetSub && parsed.subtaskTitle.length >= 2) {
    rememberAutoRefinedTitle('subtask', targetSub.id, parsed.subtaskTitle)
  }
  if (updatedBigTask && parsed.bigTaskTitle.length >= 2) {
    rememberAutoRefinedTitle('big_task', bigTask.id, parsed.bigTaskTitle)
  }
  if (shouldPersistMemory && (updatedSubtask || updatedBigTask)) {
    await recordGumiLabelRefinementActivity({
      requirementName: reqName,
      subtaskSeq: targetSub?.seq,
      oldSubtaskTitle: updatedSubtask ? snapshotSubTitle : undefined,
      newSubtaskTitle: updatedSubtask ? parsed.subtaskTitle : undefined,
      subtaskSummary: updatedSubtask ? parsed.subtaskSummary : undefined,
      oldBigTaskTitle: updatedBigTask ? snapshotBtTitle : undefined,
      newBigTaskTitle: updatedBigTask ? parsed.bigTaskTitle : undefined,
      runtime: options?.runtime,
      homeDir: options?.homeDir
    }).catch(() => undefined)
  }

  return {
    ok: true,
    updatedSubtask,
    updatedBigTask,
    ...(updatedSubtask ? { subtaskTitle: parsed.subtaskTitle } : {}),
    ...(updatedBigTask ? { bigTaskTitle: parsed.bigTaskTitle } : {})
  }
}

const tailByBigTaskId = new Map<string, Promise<void>>()

/** Non-blocking background title/summary refinement serialized per BigTask. */
export function scheduleTaskLabelRefinement(
  request: TaskLabelRefineRequest,
  runtime?: OrcaRuntimeService
): { accepted: true } {
  const prev = tailByBigTaskId.get(request.bigTaskId) ?? Promise.resolve()
  const next = prev
    .catch(() => undefined)
    .then(() => runTaskLabelRefinement(request, { runtime }).then(() => undefined))
    .catch(() => undefined)
    .finally(() => {
      if (tailByBigTaskId.get(request.bigTaskId) === next) {
        tailByBigTaskId.delete(request.bigTaskId)
      }
    })
  tailByBigTaskId.set(request.bigTaskId, next)
  return { accepted: true }
}
