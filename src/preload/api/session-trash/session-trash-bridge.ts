import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'

export const sessionTrashApi = {
  list: () => ipcRenderer.invoke('sessionTrash:list'),
  recordClosedCard: (input) => ipcRenderer.invoke('sessionTrash:recordClosedCard', input),
  restore: (itemId) => ipcRenderer.invoke('sessionTrash:restore', itemId),
  purge: (itemId) => ipcRenderer.invoke('sessionTrash:purge', itemId),
  clear: () => ipcRenderer.invoke('sessionTrash:clear')
} satisfies PreloadApi['sessionTrash']
