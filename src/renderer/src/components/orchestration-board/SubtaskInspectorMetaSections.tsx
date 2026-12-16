import { Paperclip } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import type { SubtaskItem } from '../../../../shared/orchestration-board/orchestration-board-types'

export function SubtaskInspectorMetaSections({
  subtask,
  onOpenSession
}: {
  subtask: SubtaskItem
  onOpenSession: (subtask: SubtaskItem) => void
}): React.JSX.Element {
  return (
    <>
      {subtask.attachments.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <Label variant="settings">附件 ({subtask.attachments.length})</Label>
          <div className="flex flex-col gap-1">
            {subtask.attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5 text-2xs"
              >
                {att.kind === 'image' && att.previewDataUrl ? (
                  <img
                    src={att.previewDataUrl}
                    alt={att.name}
                    className="size-8 shrink-0 rounded border border-border object-cover"
                  />
                ) : (
                  <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-all text-foreground">{att.name}</p>
                  {att.path ? (
                    <p className="break-all font-mono text-3xs text-muted-foreground">{att.path}</p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {subtask.diffStat ? (
        <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2.5">
          <span className="text-2xs font-medium text-muted-foreground">代码改动速览</span>
          <pre className="overflow-x-auto font-mono text-3xs text-foreground">
            {subtask.diffStat}
          </pre>
        </div>
      ) : null}

      {subtask.runs.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <Label variant="settings">执行记录 ({subtask.runs.length})</Label>
          <div className="scrollbar-sleek flex max-h-40 flex-col gap-1 overflow-y-auto pr-0.5">
            {subtask.runs.map((run, idx) => (
              <div
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5 text-2xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-muted-foreground">Run #{idx + 1}</span>
                  <span className="ml-2 break-words text-foreground">{run.summary}</span>
                </div>
                {run.sessionId || run.tabId ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    type="button"
                    onClick={() => onOpenSession({ ...subtask, activeRunId: run.id, slotId: null })}
                  >
                    打开会话
                  </Button>
                ) : null}
                <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                  {run.engine.agent} · {run.engine.model || '默认'}
                  {run.engine.effort ? ` (${run.engine.effort})` : ''}
                  {run.engine.contextSize === 'max' ? ' · Max' : ''}
                </span>
                {run.instruction || run.resultPreview ? (
                  <details className="w-full">
                    <summary className="cursor-pointer text-muted-foreground">
                      {run.awaitingDispatch
                        ? '送达待确认'
                        : run.resultPreview
                          ? '查看本轮交付记录'
                          : '查看本轮指令'}
                    </summary>
                    {run.instruction ? (
                      <p className="mt-1 whitespace-pre-wrap break-words">
                        {run.instruction.text}
                        {run.instruction.attachments.map((att) => `\n附件：${att.name}`)}
                      </p>
                    ) : null}
                    {run.resultPreview ? (
                      <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                        {run.resultPreview}
                      </p>
                    ) : null}
                  </details>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {subtask.routingProfile ? (
        <details className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5 text-3xs text-muted-foreground">
          <summary className="cursor-pointer select-none font-medium text-muted-foreground">
            隐式路由画像（后端自动维护，提升智能分流准召）
          </summary>
          <div className="mt-1.5 flex flex-col gap-1">
            <p>边界：{subtask.routingProfile.scopeSummary || '-'}</p>
            {subtask.routingProfile.domainTags.length > 0 ? (
              <p>主题标签：{subtask.routingProfile.domainTags.join(' / ')}</p>
            ) : null}
            {subtask.routingProfile.entityAliases.length > 0 ? (
              <p className="font-mono">
                实体词：{subtask.routingProfile.entityAliases.join(' · ')}
              </p>
            ) : null}
            {subtask.routingProfile.negativeTags.length > 0 ? (
              <p>负向排除：{subtask.routingProfile.negativeTags.join(' / ')}</p>
            ) : null}
          </div>
        </details>
      ) : null}
    </>
  )
}
