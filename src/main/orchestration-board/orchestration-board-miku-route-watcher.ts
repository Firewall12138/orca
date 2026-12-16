import { mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { FeishuMessageOrigin } from '../../shared/orchestration-board/orchestration-board-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { broadcastLaunchSubtask } from './orchestration-board-miku'
import { applyMikuRouteDecision, type MikuRouteDecision } from './orchestration-board-miku-routes'
import { sendPromptToStructuredSession } from './orchestration-board-session-delivery'
import { boardMikuRoutesDir, orchestrationBoardStore } from './orchestration-board-store'

let routeWatcherTimer: NodeJS.Timeout | null = null
let processingRoutes = false

export function installMikuRouteWatcher(
  runtime?: OrcaRuntimeService,
  options?: { replyToFeishu?: (origin: FeishuMessageOrigin, text: string) => Promise<unknown> }
): void {
  if (routeWatcherTimer) {
    return
  }
  const scan = async () => {
    if (processingRoutes) {
      return
    }
    processingRoutes = true
    try {
      const dir = boardMikuRoutesDir()
      await mkdir(dir, { recursive: true })
      const files = (await readdir(dir)).filter((name) => name.endsWith('.json'))
      for (const file of files) {
        const fullPath = join(dir, file)
        try {
          const raw = await readFile(fullPath, 'utf8')
          const decision = JSON.parse(raw) as MikuRouteDecision
          if (decision && typeof decision.stagingCardId === 'string') {
            await applyMikuRouteDecision(
              {
                getState: () => orchestrationBoardStore.getState(),
                replaceState: (next) => orchestrationBoardStore.replaceState(next),
                sendToExistingSession: (req) => sendPromptToStructuredSession(runtime, req),
                emitLaunchSubtask: broadcastLaunchSubtask,
                onFeishuRouteApplied: options?.replyToFeishu,
                runtime
              },
              decision
            )
          }
          await unlink(fullPath).catch(() => undefined)
        } catch {
          continue
        }
      }
    } catch {
      // Ignore transient filesystem errors during polling.
    } finally {
      processingRoutes = false
    }
  }
  void scan()
  routeWatcherTimer = setInterval(() => void scan(), 1000)
}
