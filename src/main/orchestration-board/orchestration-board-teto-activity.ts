import type {
  TetoDistillKind,
  TetoMergeCompressResult
} from '../../shared/orchestration-board/orchestration-board-types'
import { requireStructuredHost } from '../bots/bot-chat-session'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  appendTetoMergeLog,
  cleanTetoInline,
  ensureTetoHomeSession,
  findTetoBot,
  recordTetoDurableMemory
} from './orchestration-board-teto-bot-memory'

const DISTILL_KIND_LABELS: Record<TetoDistillKind, string> = {
  complete_subtask: '任务收口',
  absorb_subtask: '合并吸纳',
  merge_big_tasks: '大任务合流'
}

async function writeTetoHomeChatNote(
  runtime: OrcaRuntimeService | undefined,
  clientMessageId: string,
  text: string
): Promise<void> {
  const teto = findTetoBot(runtime)
  if (!runtime || !teto) {
    return
  }
  try {
    const sessionId = await ensureTetoHomeSession(runtime, teto)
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
    console.warn('[teto] failed to write Home Chat note', error)
  }
}

async function upsertTetoBotItem(
  runtime: OrcaRuntimeService | undefined,
  input: {
    uid: string
    title: string
    description: string
    closeNote: string
  }
): Promise<void> {
  const teto = findTetoBot(runtime)
  if (!runtime?.botItems || !teto) {
    return
  }
  try {
    const sessionId = await ensureTetoHomeSession(runtime, teto)
    const chatId = sessionId ? runtime.botItems.chatRootOf(sessionId) : `teto-silent:${teto.id}`
    const actor = { kind: 'bot' as const, botId: teto.id, chatId }
    const store = runtime.botItems.store(false)
    const existing = await store.get(input.uid)
    if (!existing) {
      await store.add(
        {
          uid: input.uid,
          ownerBotId: teto.id,
          chatId,
          source: sessionId
            ? { kind: 'home', title: 'Home Chat' }
            : { kind: 'chat', title: '无头合并压缩' },
          title: cleanTetoInline(input.title, 180) || 'Teto 记忆合流',
          description: input.description.slice(0, 4000),
          status: 'working',
          links: []
        },
        actor
      )
    }
    const latest = await store.get(input.uid)
    if (latest && latest.status !== 'done' && latest.status !== 'canceled') {
      await store.close(
        input.uid,
        'done',
        cleanTetoInline(input.closeNote, 200) || '已完成记忆压缩与沉淀',
        actor
      )
    }
    runtime.botItems.changed([{ uid: input.uid, ownerBotId: teto.id }])
  } catch (error) {
    console.warn('[teto] failed to sync Bot Item', error)
  }
}

export async function recordTetoMergeCompressActivity(input: {
  requirementName: string
  bigTaskTitle: string
  sourceSeq: number
  sourceTitle: string
  targetSeq: number
  targetTitle: string
  sourceAttachmentCount: number
  result: TetoMergeCompressResult
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  const at = input.at ?? Date.now()
  const modeLabel =
    input.result.mode === 'same_session_skip'
      ? '同会话免唤醒(0-Token)'
      : input.result.mode === 'no_pending_skip'
        ? `低价模型压完无新待办免唤醒(${input.result.modelUsed ?? 'fast'})`
        : input.result.mode === 'llm_compressed'
          ? `低价模型压缩增量注入(${input.result.modelUsed ?? 'fast'})`
          : '兜底短摘要注入'
  const summary = cleanTetoInline(input.result.summary, 120)
  const omittedImages =
    input.sourceAttachmentCount > 0 ? ` · 已拦截 ${input.sourceAttachmentCount} 个旧附件免重传` : ''
  const logLine = `[合并压缩] #${input.sourceSeq}→#${input.targetSeq} (${input.requirementName}/${input.bigTaskTitle}) · ${modeLabel}${omittedImages}${
    summary ? ` · ${summary}` : ''
  }`
  const noteLines = [
    `[Teto 合并压缩] #${input.sourceSeq}「${cleanTetoInline(input.sourceTitle, 32)}」→ #${input.targetSeq}「${cleanTetoInline(input.targetTitle, 32)}」`,
    `处理策略：${modeLabel}${omittedImages}`,
    ...(summary ? [`压缩摘要：${summary}`] : []),
    ...(input.result.pendingItems.length > 0
      ? [`待办增量：${input.result.pendingItems.slice(0, 3).join('；')}`]
      : [])
  ]
  const noteText = noteLines.join('\n')
  const stampKey = `${input.sourceSeq}-${input.targetSeq}-${at.toString(36)}`

  const tasks: Promise<unknown>[] = [
    appendTetoMergeLog(logLine, { runtime: input.runtime, homeDir: input.homeDir, at }),
    writeTetoHomeChatNote(input.runtime, `teto-merge:${stampKey}`, noteText),
    upsertTetoBotItem(input.runtime, {
      uid: `teto-merge-${stampKey}`,
      title: `[合并压缩] #${input.sourceSeq} → #${input.targetSeq}`,
      description: noteText,
      closeNote: modeLabel
    })
  ]
  if (summary && input.result.mode !== 'same_session_skip') {
    tasks.push(
      recordTetoDurableMemory(
        {
          kind: 'merge_compress',
          topic: `${input.requirementName}/${input.bigTaskTitle} #${input.sourceSeq}→#${input.targetSeq}`,
          summary,
          at
        },
        { runtime: input.runtime, homeDir: input.homeDir }
      )
    )
  }
  await Promise.allSettled(tasks)
}

export async function recordTetoDistillActivity(input: {
  kind: TetoDistillKind
  requirementName: string
  bigTaskTitle: string
  sourceTitle: string
  sourceSeq?: number
  summary: string
  l2Bullets: readonly string[]
  l2NotePath: string | null
  runtime?: OrcaRuntimeService
  homeDir?: string
  at?: number
}): Promise<void> {
  const at = input.at ?? Date.now()
  const kindLabel = DISTILL_KIND_LABELS[input.kind]
  const sourceRef =
    input.sourceSeq !== undefined
      ? `#${input.sourceSeq} ${cleanTetoInline(input.sourceTitle, 32)}`
      : cleanTetoInline(input.sourceTitle, 36)
  const summary = cleanTetoInline(input.summary, 120)
  const logLine = `[${kindLabel}] ${input.requirementName}/${input.bigTaskTitle} · ${sourceRef}${
    summary ? ` · ${summary}` : ''
  }`
  const noteLines = [
    `[Teto ${kindLabel}] ${input.requirementName} / ${input.bigTaskTitle}（${sourceRef}）`,
    ...(summary ? [`结论：${summary}`] : []),
    ...(input.l2Bullets.length > 0 ? [`定论：${input.l2Bullets.slice(0, 2).join('；')}`] : []),
    ...(input.l2NotePath ? [`已同步 L2：${input.l2NotePath}`] : [])
  ]
  const noteText = noteLines.join('\n')
  const stampKey = `${input.kind}-${at.toString(36)}`

  const tasks: Promise<unknown>[] = [
    appendTetoMergeLog(logLine, { runtime: input.runtime, homeDir: input.homeDir, at }),
    writeTetoHomeChatNote(input.runtime, `teto-distill:${stampKey}`, noteText),
    upsertTetoBotItem(input.runtime, {
      uid: `teto-distill-${stampKey}`,
      title: `[${kindLabel}] ${input.bigTaskTitle}`,
      description: noteText,
      closeNote: summary || `已完成${kindLabel}`
    })
  ]
  if (summary) {
    tasks.push(
      recordTetoDurableMemory(
        {
          kind: 'distill',
          topic: `${input.requirementName}/${input.bigTaskTitle}`,
          summary,
          at
        },
        { runtime: input.runtime, homeDir: input.homeDir }
      )
    )
  }
  await Promise.allSettled(tasks)
}
