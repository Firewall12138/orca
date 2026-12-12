import { ipcMain } from 'electron'
import type { SessionTrashRecordInput } from '../../../shared/session-trash/session-trash-types'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  clearSessionTrash,
  listSessionTrashItems,
  purgeSessionTrashItem,
  recordClosedCardToTrash,
  restoreSessionTrashItem,
  runPendingSessionAutoRestores
} from '../../session-trash/session-trash-service'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'

export function registerSessionTrashHandlers(store?: Store, runtime?: OrcaRuntimeService): void {
  if (!isBackgroundLaunch()) {
    setTimeout(() => {
      void runPendingSessionAutoRestores(store, runtime).catch(() => undefined)
    }, 3200)
  }
  ipcMain.handle('sessionTrash:list', () => listSessionTrashItems(store, runtime))
  ipcMain.handle('sessionTrash:recordClosedCard', (_event, input: SessionTrashRecordInput) =>
    recordClosedCardToTrash(input)
  )
  ipcMain.handle('sessionTrash:restore', (_event, itemId: string) =>
    restoreSessionTrashItem(store, runtime, itemId)
  )
  ipcMain.handle('sessionTrash:purge', (_event, itemId: string) => purgeSessionTrashItem(itemId))
  ipcMain.handle('sessionTrash:clear', () => clearSessionTrash(store, runtime))
}
