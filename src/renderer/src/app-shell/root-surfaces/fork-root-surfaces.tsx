import { Suspense } from 'react'
import { OverlayBoundary } from './app-root-surface-boundaries'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
export const OrchestrationBoardRootHost = lazyWithRetry(() =>
  import('../../components/orchestration-board/OrchestrationBoardRootHost').then((module) => ({
    default: module.OrchestrationBoardRootHost
  }))
)
export const SessionTrashRootHost = lazyWithRetry(() =>
  import('../../components/session-trash/SessionTrashRootHost').then((module) => ({
    default: module.SessionTrashRootHost
  }))
)

export function ForkRootSurfaces(): React.JSX.Element {
  return (
    <>
      <Suspense fallback={null}>
        <OverlayBoundary boundaryId="overlay.orchestration-board">
          <OrchestrationBoardRootHost />
        </OverlayBoundary>
      </Suspense>
      <Suspense fallback={null}>
        <OverlayBoundary boundaryId="overlay.session-trash">
          <SessionTrashRootHost />
        </OverlayBoundary>
      </Suspense>
    </>
  )
}
