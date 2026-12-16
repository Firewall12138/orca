import type { RawEngineHint } from '../../shared/orchestration-board/orchestration-engine-resolver'

export type StrongTriageAction =
  | 'append_subtask'
  | 'create_subtask'
  | 'create_big_task'
  | 'ephemeral_query'
  | 'escalate_miku'

export type StrongTriageDecision = {
  action: StrongTriageAction
  requirementId: string | null
  bigTaskId: string | null
  newBigTaskTitle?: string | null
  newBigTaskTopology?: 'dag' | 'triage_pipeline' | 'iterative_pool' | null
  targetSubtaskId: string | null
  title: string
  domainTags: string[]
  scopeSummary: string
  confidence: number
  reason: string
  engine?: RawEngineHint | null
}

export const TRIAGE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    action: {
      type: 'string',
      enum: [
        'append_subtask',
        'create_subtask',
        'create_big_task',
        'ephemeral_query',
        'escalate_miku'
      ]
    },
    requirementId: { type: ['string', 'null'] },
    bigTaskId: { type: ['string', 'null'] },
    newBigTaskTitle: { type: ['string', 'null'] },
    newBigTaskTopology: {
      type: ['string', 'null'],
      enum: ['dag', 'triage_pipeline', 'iterative_pool', null]
    },
    targetSubtaskId: { type: ['string', 'null'] },
    title: { type: 'string' },
    domainTags: { type: 'array', items: { type: 'string' } },
    scopeSummary: { type: 'string' },
    confidence: { type: 'number' },
    reason: { type: 'string' },
    engine: {
      type: ['object', 'null'],
      additionalProperties: false,
      properties: {
        agent: { type: ['string', 'null'] },
        model: { type: ['string', 'null'] },
        effort: { type: ['string', 'null'] },
        contextSize: { type: ['string', 'null'] }
      },
      required: ['agent', 'model', 'effort', 'contextSize']
    }
  },
  required: [
    'action',
    'requirementId',
    'bigTaskId',
    'newBigTaskTitle',
    'newBigTaskTopology',
    'targetSubtaskId',
    'title',
    'domainTags',
    'scopeSummary',
    'confidence',
    'reason',
    'engine'
  ]
}

function parseEngineHint(raw: unknown): RawEngineHint | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Record<string, unknown>
  const agent = typeof obj.agent === 'string' && obj.agent.trim() ? obj.agent.trim() : null
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : null
  const effort = typeof obj.effort === 'string' && obj.effort.trim() ? obj.effort.trim() : null
  const contextSize =
    typeof obj.contextSize === 'string' && obj.contextSize.trim() ? obj.contextSize.trim() : null
  return agent || model ? { agent, model, effort, contextSize } : null
}

export function parseStrongTriageJson(raw: string): StrongTriageDecision | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const jsonText = trimmed.startsWith('{') ? trimmed : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? '')
  if (!jsonText) {
    return null
  }
  try {
    const parsed = JSON.parse(jsonText) as Partial<StrongTriageDecision>
    if (
      parsed.action !== 'append_subtask' &&
      parsed.action !== 'create_subtask' &&
      parsed.action !== 'create_big_task' &&
      parsed.action !== 'ephemeral_query' &&
      parsed.action !== 'escalate_miku'
    ) {
      return null
    }
    const topology =
      parsed.newBigTaskTopology === 'dag' ||
      parsed.newBigTaskTopology === 'triage_pipeline' ||
      parsed.newBigTaskTopology === 'iterative_pool'
        ? parsed.newBigTaskTopology
        : null
    const confidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(1, parsed.confidence))
        : 0
    return {
      action: parsed.action,
      requirementId: typeof parsed.requirementId === 'string' ? parsed.requirementId : null,
      bigTaskId: typeof parsed.bigTaskId === 'string' ? parsed.bigTaskId : null,
      newBigTaskTitle:
        typeof parsed.newBigTaskTitle === 'string' && parsed.newBigTaskTitle.trim()
          ? parsed.newBigTaskTitle.trim().slice(0, 18)
          : null,
      newBigTaskTopology: topology,
      targetSubtaskId: typeof parsed.targetSubtaskId === 'string' ? parsed.targetSubtaskId : null,
      title: typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 60) : '',
      domainTags: Array.isArray(parsed.domainTags)
        ? parsed.domainTags
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim())
            .slice(0, 8)
        : [],
      scopeSummary:
        typeof parsed.scopeSummary === 'string' ? parsed.scopeSummary.trim().slice(0, 48) : '',
      confidence,
      reason: typeof parsed.reason === 'string' ? parsed.reason.trim() : '',
      engine: parseEngineHint(parsed.engine)
    }
  } catch {
    return null
  }
}
