import { afterEach, describe, expect, it } from 'vitest'
import { HOST_TEST_SESSION as SESSION } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createRestTestRig,
  foundRestTestChat,
  type RestTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationBoardState } from '../../shared/orchestration-board/orchestration-board-types'
import {
  boardWithPersistentSlot,
  enqueueBoundSubtask
} from '../../shared/orchestration-board/orchestration-session.test-fixture'
import {
  clearSessionDeliveryDedupCache,
  inspectStructuredSessionState,
  sendPromptToStructuredSession
} from './orchestration-board-session-delivery'
import {
  evaluateProbeOutput,
  registerExternalWaitFromInbox,
  runExternalWaitProbe,
  tickDueExternalWaits
} from './orchestration-board-probes'

function makeMemoryStore(initial: OrchestrationBoardState) {
  let state = initial
  return {
    getState: async () => state,
    mutate: async (updater: (prev: OrchestrationBoardState) => OrchestrationBoardState) => {
      state = updater(state)
      return state
    },
    current: () => state
  }
}

describe('orchestration-board external wait probes & auto-queue handoff', () => {
  let rig: RestTestRig | null = null

  afterEach(async () => {
    clearSessionDeliveryDedupCache()
    setStructuredAgentSessionHost(null)
    if (rig) {
      await rig.dispose()
      rig = null
    }
  })

  it('classifies structured terminal markers and preserves legacy readyPattern compatibility', () => {
    expect(
      evaluateProbeOutput(
        { ok: true, output: 'PENDING: I18N=RUNNING(SCM编译)' },
        'READY|OK|SUCCESS'
      )
    ).toMatchObject({ kind: 'pending' })

    expect(
      evaluateProbeOutput(
        { ok: true, output: 'TERMINAL_SUCCESS: task=3204720 all control planes succeeded' },
        'READY|OK'
      )
    ).toMatchObject({ kind: 'terminal', outcome: 'success' })

    expect(
      evaluateProbeOutput(
        { ok: true, output: 'TERMINAL_FAILED: US_TTP SCM编译 失败' },
        'READY|OK|SUCCESS'
      )
    ).toMatchObject({ kind: 'terminal', outcome: 'failed' })

    expect(
      evaluateProbeOutput(
        { ok: true, output: 'TERMINAL_WAITING: 等待人工卡点确认' },
        'READY|OK|SUCCESS'
      )
    ).toMatchObject({ kind: 'terminal', outcome: 'waiting_manual' })

    expect(evaluateProbeOutput({ ok: false, output: 'network timeout' }, 'READY|OK')).toMatchObject(
      { kind: 'transient_error' }
    )
  })

  it('registers from inbox by sessionId, delivers wake prompt into real idle structured session, and is idempotent', async () => {
    rig = await createRestTestRig()
    await foundRestTestChat(rig)
    setStructuredAgentSessionHost(rig.host)
    const runtime = {
      ensureStructuredAgentSessionHost: async () => undefined
    } as unknown as OrcaRuntimeService

    const seeded = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '部署并验收', notes: '等待流水线', now: 1000 },
      SESSION,
      'tab-1'
    )
    const store = makeMemoryStore(seeded.state)

    const liveBefore = await inspectStructuredSessionState(runtime, SESSION)
    expect(['idle', 'working']).toContain(liveBefore.state)

    const { waitId } = await registerExternalWaitFromInbox(
      {
        dedupKey: 'bits-pipeline:3204720',
        title: 'Bits 流水线 #3204720',
        command: 'orca-bits-pipeline-watch probe --task-id 3204720',
        sessionId: SESSION,
        intervalSec: 20,
        wakePrompt: '流水线已部署成功，请立即开始联调回归。'
      },
      { mutate: store.mutate, now: () => 2000 }
    )

    // Re-registering with the same dedupKey updates in-place instead of duplicating.
    const secondReg = await registerExternalWaitFromInbox(
      {
        dedupKey: 'bits-pipeline:3204720',
        title: 'Bits 流水线 #3204720 (更新)',
        command: 'orca-bits-pipeline-watch probe --task-id 3204720',
        sessionId: SESSION,
        intervalSec: 20,
        wakePrompt: '流水线已部署成功，请立即开始联调回归。'
      },
      { mutate: store.mutate, now: () => 2500 }
    )
    expect(secondReg.waitId).toBe(waitId)
    expect(store.current().externalWaits).toHaveLength(1)
    expect(store.current().externalWaits[0]?.subtaskId).toBe(seeded.subtask.id)

    // Tick 1: pending -> stays watching.
    await runExternalWaitProbe(waitId, runtime, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: true, output: 'PENDING: I18N=RUNNING(部署PPE泳道)' }),
      now: () => 3000
    })
    expect(store.current().externalWaits[0]?.status).toBe('watching')

    // Tick 2: transient CLI error -> retries without prematurely failing.
    await runExternalWaitProbe(waitId, runtime, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: false, output: 'dial tcp timeout' }),
      now: () => 25_000
    })
    expect(store.current().externalWaits[0]?.status).toBe('watching')
    expect(store.current().externalWaits[0]?.consecutiveFailures).toBe(1)

    // Tick 3: terminal success -> delivers into real SQLite host journal once.
    await runExternalWaitProbe(waitId, runtime, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({
        ok: true,
        output: 'TERMINAL_SUCCESS: I18N=成功(run=1272097249282) 泳道=ppe_i18n_env_all_poi_multi'
      }),
      now: () => 50_000
    })

    const waitAfter = store.current().externalWaits[0]!
    expect(waitAfter.status).toBe('ready')
    expect(waitAfter.terminalOutcome).toBe('success')
    expect(['sent', 'queued']).toContain(waitAfter.deliveryStatus)
    expect(waitAfter.deliveredAt).toBe(50_000)

    // Re-running probe on an already-delivered wait must not duplicate messages.
    await runExternalWaitProbe(waitId, runtime, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: true, output: 'TERMINAL_SUCCESS: repeated' }),
      now: () => 75_000
    })

    const history = await rig.host.history({ sessionId: SESSION, direction: 'tail', limit: 10 })
    const userTexts = history.page.items
      .filter((item) => item.body.kind === 'message' && item.body.role === 'user')
      .flatMap((item) =>
        item.body.kind === 'message'
          ? item.body.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : []))
          : []
      )
    expect(
      userTexts.filter((t) => t.includes('流水线已部署成功，请立即开始联调回归'))
    ).toHaveLength(1)
  })

  it('queues handoff when target session is busy and wakes with failWakePrompt on terminal failure', async () => {
    const seeded = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '线上回归', notes: '', now: 1000 },
      SESSION,
      'tab-1'
    )
    const store = makeMemoryStore(seeded.state)
    const deliveredPrompts: string[] = []

    const { waitId } = await registerExternalWaitFromInbox(
      {
        title: 'US_TTP 流水线',
        command: 'echo probe',
        sessionId: SESSION,
        intervalSec: 15,
        wakePrompt: '成功继续',
        failWakePrompt: '流水线失败，请立即查看编译日志并修复。'
      },
      { mutate: store.mutate, now: () => 10_000 }
    )

    // Not yet due after first check until interval elapses.
    const firstDue = await tickDueExternalWaits(undefined, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: true, output: 'PENDING: running' }),
      now: () => 10_000
    })
    expect(firstDue).toEqual([waitId])

    const tooEarly = await tickDueExternalWaits(undefined, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: true, output: 'TERMINAL_FAILED: compile failed' }),
      now: () => 20_000
    })
    expect(tooEarly).toEqual([])

    // Due at 25_000 -> session is working -> queued delivery with failWakePrompt.
    const ran = await tickDueExternalWaits(undefined, {
      getState: store.getState,
      mutate: store.mutate,
      runShell: async () => ({ ok: true, output: 'TERMINAL_FAILED: US_TTP SCM编译 失败' }),
      inspectSession: async () => ({
        state: 'working',
        visible: true,
        working: true,
        pendingAttention: false
      }),
      sendToSession: async ({ sessionId, prompt }) => {
        deliveredPrompts.push(prompt)
        return { ok: true, sessionId, queued: true }
      },
      now: () => 25_000
    })
    expect(ran).toEqual([waitId])
    expect(store.current().externalWaits[0]?.status).toBe('failed')
    expect(store.current().externalWaits[0]?.terminalOutcome).toBe('failed')
    expect(store.current().externalWaits[0]?.deliveryStatus).toBe('queued')
    expect(deliveredPrompts).toHaveLength(1)
    expect(deliveredPrompts[0]).toContain('流水线失败，请立即查看编译日志并修复')
    expect(deliveredPrompts[0]).toContain('US_TTP SCM编译 失败')
  })

  it('does not crash sendPromptToStructuredSession on missing runtime', async () => {
    const res = await sendPromptToStructuredSession(undefined, {
      sessionId: SESSION,
      prompt: 'noop'
    })
    expect(res.ok).toBe(false)
  })
})
