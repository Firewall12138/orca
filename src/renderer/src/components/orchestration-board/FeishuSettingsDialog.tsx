import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type {
  EngineSelection,
  MemoryEmbeddingProfile,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { EngineTriplePicker } from './EngineTriplePicker'
import { FeishuBridgeSettingsTab } from './FeishuBridgeSettingsTab'

type FeishuSettingsDialogProps = {
  open: boolean
  state: OrchestrationBoardState
  onClose: () => void
  onCommitState: (next: OrchestrationBoardState) => Promise<unknown>
}

export function FeishuSettingsDialog({
  open,
  state,
  onClose,
  onCommitState
}: FeishuSettingsDialogProps): React.JSX.Element {
  const [newRedline, setNewRedline] = useState('')

  const updateBotEngine = (botId: string, engine: EngineSelection) => {
    void onCommitState({
      ...state,
      vocaloidRoster: state.vocaloidRoster.map((bot) =>
        bot.id === botId ? { ...bot, defaultEngine: engine } : bot
      )
    })
  }

  const updateMemory = (patch: Partial<OrchestrationBoardState['memory']>) => {
    void onCommitState({ ...state, memory: { ...state.memory, ...patch } })
  }

  const addGlobalRedline = () => {
    const trimmed = newRedline.trim()
    if (!trimmed) {
      return
    }
    void onCommitState({
      ...state,
      redlines: { ...state.redlines, global: [...state.redlines.global, trimmed] }
    })
    setNewRedline('')
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>编排配置、飞书桥接与角色槽位</DialogTitle>
          <DialogDescription>
            统一管理飞书原生派单接入、Vocaloid 8 槽位默认引擎、记忆向量后端与全局安全红线。
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="feishu">
          <TabsList>
            <TabsTrigger value="feishu">飞书桥接</TabsTrigger>
            <TabsTrigger value="roster">Vocaloid 8 槽位</TabsTrigger>
            <TabsTrigger value="memory">记忆后端与红线</TabsTrigger>
          </TabsList>

          <TabsContent value="feishu" className="mt-3">
            <FeishuBridgeSettingsTab
              key={`${state.feishu.appId}-${state.feishu.enabled}-${state.feishu.defaultRoute}`}
              feishu={state.feishu}
              onStateUpdated={(next) => void onCommitState(next)}
            />
          </TabsContent>

          <TabsContent value="roster" className="mt-3">
            <div className="scrollbar-sleek flex max-h-[54vh] flex-col gap-2 overflow-y-auto pr-1">
              {state.vocaloidRoster.map((bot) => (
                <div
                  key={bot.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-2xs text-muted-foreground">#{bot.order}</span>
                    <span className="text-xs font-medium text-foreground">{bot.name}</span>
                    <Badge variant="compactMuted">{bot.roleLabel}</Badge>
                    <Badge variant="compactOutline">
                      {bot.status === 'active' ? '常驻' : '待命'}
                    </Badge>
                  </div>
                  <EngineTriplePicker
                    catalog={state.agentCatalog}
                    value={bot.defaultEngine}
                    onChange={(next) => updateBotEngine(bot.id, next)}
                    compact
                    className="sm:w-[320px]"
                  />
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="memory" className="mt-3">
            <div className="scrollbar-sleek flex max-h-[54vh] flex-col gap-4 overflow-y-auto pr-1">
              <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
                <span className="text-xs font-medium text-foreground">
                  Basic Memory 向量检索后端（可随时切换实测）
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <Label variant="settings">Embedding Profile</Label>
                    <Select
                      value={state.memory.embeddingProfile}
                      onValueChange={(val) =>
                        updateMemory({ embeddingProfile: val as MemoryEmbeddingProfile })
                      }
                    >
                      <SelectTrigger size="sm" density="compact" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="multilingual-e5-small">
                          multilingual-e5-small（轻量省内存）
                        </SelectItem>
                        <SelectItem value="bge-m3">bge-m3（本地高召回）</SelectItem>
                        <SelectItem value="internal-http">公司内网 HTTP Embedding API</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label variant="settings">Basic Memory 根目录</Label>
                    <Input
                      value={state.memory.basicMemoryRoot}
                      variant="code"
                      density="compact"
                      onChange={(event) => updateMemory({ basicMemoryRoot: event.target.value })}
                    />
                  </div>
                </div>
                {state.memory.embeddingProfile === 'internal-http' ? (
                  <Input
                    value={state.memory.httpEndpoint}
                    variant="code"
                    density="compact"
                    placeholder="https://internal-embedding.example/v1/embeddings"
                    onChange={(event) => updateMemory({ httpEndpoint: event.target.value })}
                  />
                ) : null}
                <div className="flex items-center justify-between pt-1">
                  <span className="text-2xs text-muted-foreground">启用多语言 Reranker 精排</span>
                  <Switch
                    checked={state.memory.rerankerEnabled}
                    onCheckedChange={(checked) => updateMemory({ rerankerEnabled: checked })}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
                <span className="text-xs font-medium text-foreground">永久级全局安全红线</span>
                <div className="flex flex-col gap-1">
                  {state.redlines.global.map((line, idx) => (
                    <div
                      key={line}
                      className="flex items-center justify-between gap-2 rounded border border-border/60 bg-muted/20 px-2.5 py-1.5 text-2xs text-foreground"
                    >
                      <span className="min-w-0 flex-1">{line}</span>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="移除红线"
                        onClick={() =>
                          void onCommitState({
                            ...state,
                            redlines: {
                              ...state.redlines,
                              global: state.redlines.global.filter((_, i) => i !== idx)
                            }
                          })
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 pt-1">
                  <Input
                    value={newRedline}
                    density="compact"
                    placeholder="追加一条永久红线..."
                    className="flex-1"
                    onChange={(event) => setNewRedline(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        addGlobalRedline()
                      }
                    }}
                  />
                  <Button type="button" size="sm" variant="secondary" onClick={addGlobalRedline}>
                    <Plus className="size-3" />
                    添加
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
