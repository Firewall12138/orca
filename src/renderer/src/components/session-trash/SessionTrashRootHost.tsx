import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import type { SessionTrashItem } from '../../../../shared/session-trash/session-trash-types'
import { OPEN_SESSION_TRASH_EVENT } from './session-trash-events'
import { SessionTrashDialog } from './SessionTrashDialog'

function resolveWorkspaceName(workspaceId: string): string {
  const state = useAppStore.getState()
  for (const list of Object.values(state.worktreesByRepo)) {
    const found = list.find((wt) => wt.id === workspaceId)
    if (found) {
      return found.displayName?.trim() || found.branch || workspaceId
    }
  }
  const folder = state.folderWorkspaces.find((fw) => `folder:${fw.id}` === workspaceId)
  if (folder) {
    return folder.name
  }
  const sep = workspaceId.indexOf('::')
  return sep !== -1
    ? workspaceId
        .slice(sep + 2)
        .split('/')
        .at(-1) || workspaceId
    : workspaceId
}

/** Standalone Orca Trash host: records closed cards across workspaces and restores closed conversations/tabs. */
export function SessionTrashRootHost(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [items, setItems] = useState<SessionTrashItem[]>([])
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const seenClosedIdsRef = useRef<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const list = await window.api.sessionTrash.list()
      setItems(list)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const onOpen = () => {
      setOpen(true)
      void refresh()
    }
    window.addEventListener(OPEN_SESSION_TRASH_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_SESSION_TRASH_EVENT, onOpen)
  }, [refresh])

  // Mirror newly closed browser/editor/terminal cards into persistent standalone Trash.
  useEffect(() => {
    const seed = useAppStore.getState()
    for (const [wt, list] of Object.entries(seed.recentlyClosedBrowserTabsByWorktree)) {
      for (const snap of list) {
        seenClosedIdsRef.current.add(`b:${wt}:${snap.workspace.id}`)
      }
    }
    for (const [wt, list] of Object.entries(seed.recentlyClosedEditorTabsByWorktree)) {
      for (const snap of list) {
        seenClosedIdsRef.current.add(`e:${wt}:${snap.reopenId}`)
      }
    }
    for (const [wt, list] of Object.entries(seed.recentlyClosedTerminalTabsByWorktree)) {
      for (const snap of list) {
        seenClosedIdsRef.current.add(`t:${wt}:${snap.customTitle ?? ''}:${snap.startupCwd ?? ''}`)
      }
    }
    return useAppStore.subscribe((state, prev) => {
      if (state.recentlyClosedBrowserTabsByWorktree !== prev.recentlyClosedBrowserTabsByWorktree) {
        for (const [wt, list] of Object.entries(state.recentlyClosedBrowserTabsByWorktree)) {
          const head = list[0]
          if (!head) {
            continue
          }
          const key = `b:${wt}:${head.workspace.id}`
          if (!seenClosedIdsRef.current.has(key)) {
            seenClosedIdsRef.current.add(key)
            const page = head.pages[0]
            void window.api.sessionTrash.recordClosedCard({
              kind: 'browser',
              workspaceId: wt,
              workspaceLabel: resolveWorkspaceName(wt),
              title: page?.title || head.workspace.title || page?.url || '网页标签',
              url: page?.url || head.workspace.url
            })
          }
        }
      }
      if (state.recentlyClosedEditorTabsByWorktree !== prev.recentlyClosedEditorTabsByWorktree) {
        for (const [wt, list] of Object.entries(state.recentlyClosedEditorTabsByWorktree)) {
          const head = list[0]
          if (!head) {
            continue
          }
          const key = `e:${wt}:${head.reopenId}`
          if (!seenClosedIdsRef.current.has(key)) {
            seenClosedIdsRef.current.add(key)
            void window.api.sessionTrash.recordClosedCard({
              kind: 'editor',
              workspaceId: wt,
              workspaceLabel: resolveWorkspaceName(wt),
              title: head.relativePath || head.filePath.split('/').at(-1) || '文件标签',
              filePath: head.filePath
            })
          }
        }
      }
      if (
        state.recentlyClosedTerminalTabsByWorktree !== prev.recentlyClosedTerminalTabsByWorktree
      ) {
        for (const [wt, list] of Object.entries(state.recentlyClosedTerminalTabsByWorktree)) {
          const head = list[0]
          if (!head) {
            continue
          }
          const key = `t:${wt}:${head.customTitle ?? ''}:${head.startupCwd ?? ''}`
          if (!seenClosedIdsRef.current.has(key)) {
            seenClosedIdsRef.current.add(key)
            void window.api.sessionTrash.recordClosedCard({
              kind: 'terminal',
              workspaceId: wt,
              workspaceLabel: resolveWorkspaceName(wt),
              title: head.customTitle || '终端标签',
              cwd: head.startupCwd
            })
          }
        }
      }
    })
  }, [])

  const handleRestore = async (item: SessionTrashItem) => {
    const res = await window.api.sessionTrash.restore(item.id)
    if (!res.ok) {
      toast.error(res.error || '恢复失败')
      return
    }
    const store = useAppStore.getState()
    activateAndRevealWorkspace(item.workspaceId, {
      navigationIntent: 'user-open',
      showWorkspaceList: true
    })
    if (item.kind === 'browser' && item.url) {
      store.createBrowserTab(item.workspaceId, item.url, { title: item.title })
    } else if (item.kind === 'editor' && item.filePath) {
      store.openFile({
        filePath: item.filePath,
        relativePath: item.title,
        worktreeId: item.workspaceId,
        language: 'plaintext',
        mode: 'edit'
      })
    } else if (item.kind === 'terminal') {
      store.createTab(item.workspaceId)
    }
    setItems((prev) => prev.filter((entry) => entry.id !== item.id))
    toast.success(`已恢复至「${item.workspaceLabel}」`)
    setOpen(false)
  }

  const handlePurge = async (item: SessionTrashItem) => {
    await window.api.sessionTrash.purge(item.id)
    setItems((prev) => prev.filter((entry) => entry.id !== item.id))
  }

  const handleClearAll = async () => {
    await window.api.sessionTrash.clear()
    setItems([])
    toast.info('已清空回收站列表')
  }

  return (
    <SessionTrashDialog
      open={open}
      loading={loading}
      items={items}
      activeWorktreeId={activeWorktreeId}
      onClose={() => setOpen(false)}
      onRefresh={refresh}
      onRestore={handleRestore}
      onPurge={handlePurge}
      onClearAll={handleClearAll}
    />
  )
}
