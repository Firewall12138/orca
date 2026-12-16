import type {
  GumiSubtaskAssembleResult,
  RequirementSeedResult,
  StagingSuggestion
} from '../../shared/orchestration-board/orchestration-board-types'
import { requireStructuredHost } from '../bots/bot-chat-session'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  appendGumiTriageLog,
  cleanGumiInline,
  ensureGumiHomeSession,
  findGumiBot
} from './orchestration-board-gumi-memory'

export function gumiTriageNoteId(cardId: string): string {
  return `gumi-triage:${cardId}`
}

export function gumiTriageItemUid(cardId: string): string {
  return `gumi-triage-${cardId}`
}

export function buildGumiTriageNoteText(input: {
  title: string
  summary: string | null
  suggestion: StagingSuggestion | null
  feedbackLine?: string | null
}): string {
  const lines = [`[GUMI 静默分拣] ${cleanGumiInline(input.title, 60)}`]
  if (input.suggestion) {
    const pct = Math.round(input.suggestion.confidence * 100)
    const reason = cleanGumiInline(input.suggestion.reason, 80)
    lines.push(
      `建议归属：${input.suggestion.requirementName}（${pct}%）${reason ? ` · ${reason}` : ''}`
    )
  } else {
    lines.push('建议归属：暂未命中现有需求，等待主人拖拽或新建需求')
  }
  const summary = cleanGumiInline(input.summary, 140)
  if (summary) {
    lines.push(`摘要：${summary}`)
  }
  if (input.feedbackLine) {
    lines.push(input.feedbackLine)
  }
  return lines.join('\n')
}

export async function writeGumiHomeChatNote(
  runtime: OrcaRuntimeService | undefined,
  clientMessageId: string,
  text: string
): Promise<void> {
  const gumi = findGumiBot(runtime)
  if (!runtime || !gumi) {
    return
  }
  try {
    const sessionId = await ensureGumiHomeSession(runtime, gumi)
    if (!sessionId) {
      return
    }
    const host = await requireStructuredHost(runtime)
    await writeStructuredAgentSessionOrcaNote(host, sessionId, clientMessageId, {
      kind: 'status',
      text,
      tone: 'notice'
    })
  } catch (error) {
    console.warn('[gumi] failed to write Home Chat note', error)
  }
}

export async function upsertGumiBotItem(
  runtime: OrcaRuntimeService | undefined,
  input: {
    uid: string
    title: string
    description: string
    comment?: string
    closeAs?: 'done' | 'canceled'
    closeNote?: string
    initialStatus?: 'planned' | 'working'
  }
): Promise<void> {
  const gumi = findGumiBot(runtime)
  if (!runtime?.botItems || !gumi) {
    return
  }
  try {
    const sessionId = await ensureGumiHomeSession(runtime, gumi)
    const chatId = sessionId ? runtime.botItems.chatRootOf(sessionId) : `gumi-silent:${gumi.id}`
    const actor = { kind: 'bot' as const, botId: gumi.id, chatId }
    const store = runtime.botItems.store(false)
    const existing = await store.get(input.uid)

    if (!existing) {
      await store.add(
        {
          uid: input.uid,
          ownerBotId: gumi.id,
          chatId,
          source: sessionId
            ? { kind: 'home', title: 'Home Chat' }
            : { kind: 'chat', title: '静默收件分拣' },
          title: cleanGumiInline(input.title, 180) || 'GUMI 静默整理',
          description: input.description.slice(0, 4000),
          status: input.initialStatus ?? 'planned',
          links: []
        },
        actor
      )
    } else if (existing.status !== 'done' && existing.status !== 'canceled') {
      await store.set(
        input.uid,
        {
          title: cleanGumiInline(input.title, 180) || existing.title,
          description: input.description.slice(0, 4000)
        },
        actor
      )
    }

    if (input.comment?.trim()) {
      await store.comment(input.uid, input.comment.trim().slice(0, 2000), actor)
    }

    if (input.closeAs) {
      const latest = await store.get(input.uid)
      if (latest && latest.status !== 'done' && latest.status !== 'canceled') {
        await store.close(
          input.uid,
          input.closeAs,
          cleanGumiInline(input.closeNote, 200) ||
            (input.closeAs === 'canceled' ? '待办已从收件箱移除' : '已完成整理与归位'),
          actor
        )
      }
    }

    runtime.botItems.changed([{ uid: input.uid, ownerBotId: gumi.id }])
  } catch (error) {
    console.warn('[gumi] failed to sync Bot Item', error)
  }
}

export async function recordGumiStagingClassification(input: {
  cardId: string
  originalTitle: string
  finalTitle: string
  body: string
  summary: string | null
  suggestion: StagingSuggestion | null
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  const title = cleanGumiInline(input.finalTitle || input.originalTitle, 60)
  const summary = cleanGumiInline(input.summary, 140) || null
  const logSegment = input.suggestion
    ? `[分拣] 「${title}」 → 建议「${input.suggestion.requirementName}」(${Math.round(
        input.suggestion.confidence * 100
      )}%) · ${cleanGumiInline(input.suggestion.reason, 60)}`
    : `[分拣] 「${title}」 → 未命中已有需求`
  const noteText = buildGumiTriageNoteText({ title, summary, suggestion: input.suggestion })
  const description = [
    noteText,
    input.originalTitle && input.originalTitle !== input.finalTitle
      ? `原始标题：${cleanGumiInline(input.originalTitle, 100)}`
      : '',
    input.body ? `原文片段：${cleanGumiInline(input.body, 220)}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  await Promise.allSettled([
    appendGumiTriageLog(logSegment, {
      runtime: input.runtime,
      homeDir: input.homeDir,
      at: input.at
    }),
    writeGumiHomeChatNote(input.runtime, gumiTriageNoteId(input.cardId), noteText),
    upsertGumiBotItem(input.runtime, {
      uid: gumiTriageItemUid(input.cardId),
      title: `[分拣] ${title}`,
      description,
      initialStatus: 'planned'
    })
  ])
}

export async function recordGumiRequirementSeed(input: {
  rawContext: string
  result: RequirementSeedResult
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  if (input.result.assembledBy !== 'gumi') {
    return
  }
  const at = input.at ?? Date.now()
  const title = `[需求装配] ${input.result.requirementName} / ${input.result.bigTaskTitle}`
  const summary = cleanGumiInline(input.result.summary, 140)
  const noteText = [
    `[GUMI 需求骨架装配] 需求「${input.result.requirementName}」 / 大任务「${input.result.bigTaskTitle}」`,
    `首条小任务：${input.result.subtaskTitle}`,
    ...(summary ? [`摘要：${summary}`] : [])
  ].join('\n')
  const logLine = `[需求装配] 需求「${input.result.requirementName}」/ 大任务「${input.result.bigTaskTitle}」/ 小任务「${input.result.subtaskTitle}」${
    summary ? ` · ${summary}` : ''
  }`

  await Promise.allSettled([
    appendGumiTriageLog(logLine, { runtime: input.runtime, homeDir: input.homeDir, at }),
    writeGumiHomeChatNote(input.runtime, `gumi-seed:${at.toString(36)}`, noteText),
    upsertGumiBotItem(input.runtime, {
      uid: `gumi-seed-${at.toString(36)}`,
      title,
      description: `${noteText}\n原文片段：${cleanGumiInline(input.rawContext, 220)}`,
      initialStatus: 'working',
      closeAs: 'done',
      closeNote: `已装配需求「${input.result.requirementName}」初始骨架`
    })
  ])
}

export async function recordGumiSubtaskAssemble(input: {
  requirementName: string
  bigTaskTitle: string
  rawTitle: string
  result: GumiSubtaskAssembleResult
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  if (input.result.assembledBy !== 'gumi') {
    return
  }
  const at = input.at ?? Date.now()
  const summary = cleanGumiInline(input.result.summary, 140)
  const noteText = [
    `[GUMI 小任务装配] ${input.requirementName} / ${input.bigTaskTitle} → ${input.result.title}`,
    ...(summary ? [`摘要：${summary}`] : [])
  ].join('\n')
  const logLine = `[小任务装配] 「${input.requirementName} / ${input.bigTaskTitle}」→「${input.result.title}」${
    summary ? ` · ${summary}` : ''
  }`

  await Promise.allSettled([
    appendGumiTriageLog(logLine, { runtime: input.runtime, homeDir: input.homeDir, at }),
    writeGumiHomeChatNote(input.runtime, `gumi-subtask:${at.toString(36)}`, noteText),
    upsertGumiBotItem(input.runtime, {
      uid: `gumi-subtask-${at.toString(36)}`,
      title: `[小任务装配] ${input.result.title}`,
      description: `${noteText}\n原始输入：${cleanGumiInline(input.rawTitle, 120)}`,
      initialStatus: 'working',
      closeAs: 'done',
      closeNote: `已装配至「${input.bigTaskTitle}」`
    })
  ])
}
