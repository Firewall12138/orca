import type {
  SessionTrashItem,
  SessionTrashRecordInput,
  SessionTrashRestoreResult
} from '../../../shared/session-trash/session-trash-types'

export type SessionTrashApi = {
  list: () => Promise<SessionTrashItem[]>
  recordClosedCard: (input: SessionTrashRecordInput) => Promise<SessionTrashItem>
  restore: (itemId: string) => Promise<SessionTrashRestoreResult>
  purge: (itemId: string) => Promise<void>
  clear: () => Promise<void>
}
