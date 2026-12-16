import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type KeyedFact = {
  key: string
  position: number
  text: string
}

function buildKeyedFacts(facts: readonly string[]): KeyedFact[] {
  const seen = new Map<string, number>()
  const result: KeyedFact[] = []
  let position = 0
  for (const text of facts) {
    const count = (seen.get(text) ?? 0) + 1
    seen.set(text, count)
    result.push({ key: `${text}::${count}`, position, text })
    position += 1
  }
  return result
}

type BigTaskPinnedFactsSectionProps = {
  pinnedFacts: readonly string[]
  onChangeFacts: (nextFacts: string[]) => Promise<void>
}

export function BigTaskPinnedFactsSection({
  pinnedFacts,
  onChangeFacts
}: BigTaskPinnedFactsSectionProps): React.JSX.Element {
  const [newFactText, setNewFactText] = useState('')
  const [editingFactPos, setEditingFactPos] = useState<number | null>(null)
  const [editingFactDraft, setEditingFactDraft] = useState('')
  const keyedFacts = useMemo(() => buildKeyedFacts(pinnedFacts), [pinnedFacts])

  const handleAddFact = async () => {
    const trimmed = newFactText.trim()
    if (!trimmed) {
      return
    }
    await onChangeFacts([...pinnedFacts, trimmed])
    setNewFactText('')
  }

  const handleCommitEditFact = async (position: number) => {
    const trimmed = editingFactDraft.trim()
    setEditingFactPos(null)
    if (!trimmed || trimmed === pinnedFacts[position]) {
      return
    }
    await onChangeFacts(pinnedFacts.map((item, idx) => (idx === position ? trimmed : item)))
  }

  const handleDeleteFact = async (position: number) => {
    await onChangeFacts(pinnedFacts.filter((_, idx) => idx !== position))
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          置顶定论与事实 ({pinnedFacts.length})
        </h3>
        <span className="text-3xs text-muted-foreground">
          启动该大任务下任意小任务时会自动注入上下文
        </span>
      </div>

      {keyedFacts.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
          暂无置顶定论，可在下方补充关键背景、设计文档路径、约束或已确认结论。
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {keyedFacts.map((fact) => {
            const isEditing = editingFactPos === fact.position
            return (
              <div
                key={fact.key}
                className="group flex items-start gap-2 rounded-lg border border-border/70 bg-background/80 px-3 py-2"
              >
                <span className="mt-1 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
                {isEditing ? (
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Textarea
                      value={editingFactDraft}
                      rows={2}
                      autoFocus
                      onChange={(event) => setEditingFactDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setEditingFactPos(null)
                        }
                      }}
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setEditingFactPos(null)}
                      >
                        取消
                      </Button>
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        onClick={() => void handleCommitEditFact(fact.position)}
                      >
                        保存定论
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-5 text-foreground">
                      {fact.text}
                    </p>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-75 transition-opacity group-hover:opacity-100">
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label="编辑定论"
                        onClick={() => {
                          setEditingFactPos(fact.position)
                          setEditingFactDraft(fact.text)
                        }}
                      >
                        <Pencil className="size-3" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label="删除定论"
                        onClick={() => void handleDeleteFact(fact.position)}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex items-start gap-2">
        <Textarea
          value={newFactText}
          rows={2}
          placeholder="新增置顶定论或事实（如：设计文档路径、接口约定、不可违背的约束）..."
          className="min-w-0 flex-1"
          onChange={(event) => setNewFactText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void handleAddFact()
            }
          }}
        />
        <Button
          type="button"
          variant="secondary"
          size="xs"
          disabled={!newFactText.trim()}
          onClick={() => void handleAddFact()}
        >
          <Plus className="size-3" />
          添加定论
        </Button>
      </div>
    </section>
  )
}
