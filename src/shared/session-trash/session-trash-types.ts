export type SessionTrashItemKind = 'agent-session' | 'browser' | 'editor' | 'terminal'

export type SessionTrashItem = {
  id: string
  kind: SessionTrashItemKind
  sessionId?: string
  workspaceId: string
  workspaceLabel: string
  title: string
  agent?: string
  preview?: string
  url?: string
  filePath?: string
  cwd?: string
  closedAt: number
  updatedAt: number
}

export type SessionTrashRecordInput = {
  kind: Exclude<SessionTrashItemKind, 'agent-session'>
  workspaceId: string
  workspaceLabel: string
  title: string
  url?: string
  filePath?: string
  cwd?: string
}

export type SessionTrashRestoreResult = {
  ok: boolean
  error?: string
  item?: SessionTrashItem
}
