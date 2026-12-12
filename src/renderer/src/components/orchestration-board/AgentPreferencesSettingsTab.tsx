import { EyeOff, RefreshCw, RotateCcw, Search, Star } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import {
  normalizeAgentVisibilityPreferences,
  sortAgentCatalog
} from '../../../../shared/orchestration-board/orchestration-agent-catalog'
import type {
  AgentVisibilityPreferences,
  OrchestrationAgentId,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'

type AgentPreferencesSettingsTabProps = {
  state: OrchestrationBoardState
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}

export function AgentPreferencesSettingsTab({
  state,
  onCommitState
}: AgentPreferencesSettingsTabProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const prefs = state.agentPreferences
  const favoriteSet = useMemo(() => new Set(prefs.favorites), [prefs.favorites])
  const hiddenSet = useMemo(() => new Set(prefs.hidden), [prefs.hidden])

  const orderedCatalog = useMemo(
    () => sortAgentCatalog(state.agentCatalog, prefs),
    [prefs, state.agentCatalog]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return orderedCatalog
    }
    return orderedCatalog.filter(
      (item) => item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)
    )
  }, [orderedCatalog, query])

  const installedCount = useMemo(
    () => state.agentCatalog.filter((item) => item.available).length,
    [state.agentCatalog]
  )

  const updatePreferences = (next: Partial<AgentVisibilityPreferences>) => {
    void onCommitState({
      ...state,
      agentPreferences: normalizeAgentVisibilityPreferences({ ...prefs, ...next })
    })
  }

  const toggleFavorite = (id: OrchestrationAgentId) => {
    if (favoriteSet.has(id)) {
      updatePreferences({ favorites: prefs.favorites.filter((item) => item !== id) })
      return
    }
    updatePreferences({
      favorites: [...prefs.favorites, id],
      hidden: prefs.hidden.filter((item) => item !== id)
    })
  }

  const setVisible = (id: OrchestrationAgentId, visible: boolean) => {
    if (visible) {
      updatePreferences({ hidden: prefs.hidden.filter((item) => item !== id) })
      return
    }
    updatePreferences({
      favorites: prefs.favorites.filter((item) => item !== id),
      hidden: [...prefs.hidden, id]
    })
  }

  const handleHideUninstalled = () => {
    const nextHidden = state.agentCatalog
      .filter((item) => !item.available && !favoriteSet.has(item.id))
      .map((item) => item.id)
    updatePreferences({ hidden: nextHidden })
    toast.success(`已隐藏 ${nextHidden.length} 个本机未检测到的智能体`)
  }

  const handleShowAll = () => {
    updatePreferences({ hidden: [], onlyShowFavorites: false })
    toast.success('已恢复显示全部智能体')
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      const refreshed = await window.api.orchestrationBoard.refreshCatalog()
      const detected = refreshed.agentCatalog.filter((item) => item.available).length
      toast.success(`已刷新智能体目录，本机检测到 ${detected} 个可用智能体`)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2.5">
          <Switch
            size="compact"
            checked={prefs.onlyShowFavorites}
            onCheckedChange={(checked) => updatePreferences({ onlyShowFavorites: checked })}
          />
          <div className="flex flex-col">
            <span className="text-xs font-medium text-foreground">仅显示常用智能体</span>
            <span className="text-3xs text-muted-foreground">
              开启后，下拉选择器优先仅列出已星标的常用智能体（需至少星标 1 个）
            </span>
          </div>
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="xs" onClick={handleHideUninstalled}>
            <EyeOff className="size-3" />
            隐藏未安装
          </Button>
          <Button type="button" variant="ghost" size="xs" onClick={handleShowAll}>
            <RotateCcw className="size-3" />
            全部显示
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
            刷新检测
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-1 items-center gap-1.5">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            value={query}
            density="compact"
            placeholder="搜索全部 Orca 支持的智能体..."
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <span className="shrink-0 font-mono text-3xs text-muted-foreground">
          已安装 {installedCount}/{state.agentCatalog.length} · 常用 {prefs.favorites.length} ·
          已隐藏 {prefs.hidden.length}
        </span>
      </div>

      <div className="scrollbar-sleek flex max-h-[46vh] flex-col gap-1.5 overflow-y-auto pr-1">
        {filtered.map((agent) => {
          const isFavorite = favoriteSet.has(agent.id)
          const isHidden = hiddenSet.has(agent.id)
          return (
            <div
              key={agent.id}
              className={cn(
                'flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2 transition-opacity',
                isHidden && 'opacity-55'
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex size-6 shrink-0 items-center justify-center rounded border border-border/60 bg-background">
                  <AgentIcon agent={agent.id} size={14} monochrome={isHidden} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground">
                      {agent.label}
                    </span>
                    <span className="font-mono text-3xs text-muted-foreground">{agent.id}</span>
                    {agent.available ? (
                      <Badge variant="compactOutline">已安装</Badge>
                    ) : (
                      <Badge variant="compactMuted">未检测</Badge>
                    )}
                    {agent.models.length > 0 ? (
                      <span className="text-3xs text-muted-foreground">
                        {agent.models.length} 模型
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant={isFavorite ? 'secondary' : 'ghost'}
                  size="xs"
                  aria-pressed={isFavorite}
                  onClick={() => toggleFavorite(agent.id)}
                >
                  <Star
                    className={cn(
                      'size-3',
                      isFavorite ? 'fill-current text-foreground' : 'text-muted-foreground'
                    )}
                  />
                  常用
                </Button>
                <Switch
                  size="compact"
                  checked={!isHidden}
                  aria-label={`${agent.label} 在选择器中显示`}
                  onCheckedChange={(checked) => setVisible(agent.id, checked)}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
