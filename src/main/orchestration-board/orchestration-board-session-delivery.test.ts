import { afterEach, describe, expect, it } from 'vitest'
import { HOST_TEST_SESSION as SESSION } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createRestTestRig,
  foundRestTestChat,
  type RestTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { chatPaneKey } from '../../shared/agent-session/view/chat-pane-address'
import {
  boardWithPersistentSlot,
  enqueueBoundSubtask
} from '../../shared/orchestration-board/orchestration-session.test-fixture'
import { queueInstruction } from '../../shared/orchestration-board/orchestration-instructions'
import { reconcileSubtasksWithLiveSessions } from '../../shared/orchestration-board/orchestration-session-projection'
import { assembleSubtaskLaunchPrompt } from '../../shared/orchestration-board/orchestration-board-prompt'
import {
  clearSessionDeliveryDedupCache,
  sendPromptToStructuredSession
} from './orchestration-board-session-delivery'

describe('orchestration-board hot-slot structured session delivery', () => {
  let rig: RestTestRig | null = null

  afterEach(async () => {
    clearSessionDeliveryDedupCache()
    setStructuredAgentSessionHost(null)
    if (rig) {
      await rig.dispose()
      rig = null
    }
  })

  it('delivers a relay once to the original host journal without replaying the initial request', async () => {
    rig = await createRestTestRig()
    await foundRestTestChat(rig)
    setStructuredAgentSessionHost(rig.host)
    const runtime = {
      ensureStructuredAgentSessionHost: async () => undefined
    } as unknown as OrcaRuntimeService
    const owner = enqueueBoundSubtask(
      boardWithPersistentSlot(null, null),
      { bigTaskId: 'bt-1', title: '原任务', notes: '不可重放', now: 1000 },
      SESSION,
      'tab'
    )
    const initial = queueInstruction(owner.state, owner.subtask.id, {
      id: 'step-two',
      title: '检查交付',
      text: '核对上一步输出',
      attachments: [],
      feishuOrigin: null,
      createdAt: 1200
    })
    const { state } = reconcileSubtasksWithLiveSessions(
      initial,
      [
        {
          paneKey: chatPaneKey(SESSION),
          tabId: 'tab',
          worktreeId: 'wt-1',
          dotState: 'done',
          bucket: 'done',
          finishedAt: 1500,
          lastAgentMessage: '已交付'
        }
      ],
      new Set(),
      1600
    )
    const subtask = state.subtasks[0]!
    const prompt = assembleSubtaskLaunchPrompt({
      state,
      subtask,
      requirement: state.requirements[0]!,
      bigTask: state.bigTasks[0]!,
      continuingSession: true
    })
    const sessionId = subtask.runs.at(-1)!.sessionId!
    await sendPromptToStructuredSession(runtime, { sessionId, prompt })
    await sendPromptToStructuredSession(runtime, { sessionId, prompt })
    const history = await rig.host.history({ sessionId: SESSION, direction: 'tail', limit: 10 })
    const text = history.page.items
      .flatMap(({ body }) =>
        body.kind === 'message' && body.role === 'user'
          ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []))
          : []
      )
      .join('\n')
    expect(text.match(/核对上一步输出/g)).toHaveLength(1)
    expect(text).not.toContain('不可重放')
  })

  it('delivers follow-up prompt + image attachment into an existing structured session via real host and SQLite journal', async () => {
    rig = await createRestTestRig()
    await foundRestTestChat(rig)
    setStructuredAgentSessionHost(rig.host)

    const runtime = {
      ensureStructuredAgentSessionHost: async () => undefined
    } as unknown as OrcaRuntimeService

    const res = await sendPromptToStructuredSession(runtime, {
      sessionId: SESSION,
      prompt: '[任务 #40] orca的bug\n复用已有热槽位继续执行',
      attachments: [
        {
          id: 'att-shot-1',
          kind: 'image',
          name: 'pasted-image.png',
          mimeType: 'image/png',
          path: '/tmp/orchestration-board/attachments/pasted-image.png'
        }
      ]
    })

    expect(res).toEqual({ ok: true, sessionId: SESSION })
    const duplicate = await sendPromptToStructuredSession(runtime, {
      sessionId: SESSION,
      prompt: '[任务 #40] orca的bug\n复用已有热槽位继续执行',
      attachments: [
        {
          id: 'att-shot-1',
          kind: 'image',
          name: 'pasted-image.png',
          mimeType: 'image/png',
          path: '/tmp/orchestration-board/attachments/pasted-image.png'
        }
      ]
    })
    expect(duplicate).toEqual({ ok: true, sessionId: SESSION, deduplicated: true })
    const history = await rig.host.history({ sessionId: SESSION, direction: 'tail', limit: 10 })
    const textItems = history.page.items
      .filter((item) => item.body.kind === 'message' && item.body.role === 'user')
      .flatMap((item) => (item.body.kind === 'message' ? item.body.blocks : []))
    expect(
      textItems.filter((b) => b.type === 'text' && b.text.includes('复用已有热槽位继续执行'))
    ).toHaveLength(1)
    expect(
      textItems.some(
        (b) =>
          b.type === 'image-ref' &&
          b.path === '/tmp/orchestration-board/attachments/pasted-image.png'
      )
    ).toBe(true)

    const missing = await sendPromptToStructuredSession(runtime, {
      sessionId: 'non-existent-session',
      prompt: 'should fail cleanly'
    })
    expect(missing.ok).toBe(false)
    expect(missing.error).toBeTruthy()
  })
})
