import type { PreloadApi } from '../../../../../preload/api-types'

export function createWebSessionTrashApi(): PreloadApi['sessionTrash'] {
  return {
    list: async () => [],
    recordClosedCard: async (input) => ({
      id: `card:${Date.now()}`,
      kind: input.kind,
      workspaceId: input.workspaceId,
      workspaceLabel: input.workspaceLabel,
      title: input.title,
      closedAt: Date.now(),
      updatedAt: Date.now()
    }),
    restore: async () => ({ ok: false, error: 'Session trash is only available on desktop' }),
    purge: async () => undefined,
    clear: async () => undefined
  }
}
