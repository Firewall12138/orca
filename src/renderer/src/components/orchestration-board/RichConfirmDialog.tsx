import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/class-names'
import type {
  AgentCatalogItem,
  AgentVisibilityPreferences,
  EngineSelection,
  RichAttachment
} from '../../../../shared/orchestration-board/orchestration-board-types'
import { EngineTriplePicker } from './EngineTriplePicker'
import { RichInputAttachmentBar } from './RichInputAttachmentBar'

export type ConfirmIntentMode =
  | 'merge_big_task'
  | 'merge_subtask'
  | 'absorb_subtask'
  | 'discard_subtask'
  | 'urgent_subtask'
  | 'intake_big_task'
  | 'staging_to_subtask'
  | 'staging_to_miku'
  | 'merge_staging'

export type RichConfirmRequest = {
  mode: ConfirmIntentMode
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  defaultEngine?: EngineSelection
  showEnginePicker?: boolean
  dirtyCount?: number
  onConfirm: (result: {
    note: string
    attachments: RichAttachment[]
    engine?: EngineSelection
    subtaskDropAction?: 'append' | 'queue_after' | 'urgent'
    gitAction?: 'keep' | 'stash' | 'discard'
    sessionAction?: 'board_only' | 'archive_session'
  }) => Promise<void> | void
}

function RichConfirmDialogBody({
  request,
  catalog,
  agentPreferences,
  onClose
}: {
  request: RichConfirmRequest
  catalog: readonly AgentCatalogItem[]
  agentPreferences?: AgentVisibilityPreferences
  onClose: () => void
}): React.JSX.Element {
  const [note, setNote] = useState('')
  const [attachments, setAttachments] = useState<RichAttachment[]>([])
  const [engine, setEngine] = useState<EngineSelection>(
    () => request.defaultEngine ?? { agent: 'trae', model: 'glm-5.4', effort: 'max' }
  )
  const [subtaskDropAction, setSubtaskDropAction] = useState<'append' | 'queue_after' | 'urgent'>(
    'append'
  )
  const [gitAction, setGitAction] = useState<'keep' | 'stash' | 'discard'>('keep')
  const [sessionAction, setSessionAction] = useState<'board_only' | 'archive_session'>('board_only')
  const [submitting, setSubmitting] = useState(false)

  const handleConfirm = async () => {
    setSubmitting(true)
    try {
      await request.onConfirm({
        note,
        attachments,
        engine: request.showEnginePicker ? engine : undefined,
        subtaskDropAction: request.mode === 'staging_to_subtask' ? subtaskDropAction : undefined,
        gitAction: request.mode === 'discard_subtask' ? gitAction : undefined,
        sessionAction: request.mode === 'discard_subtask' ? sessionAction : undefined
      })
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{request.title}</DialogTitle>
          <DialogDescription>{request.description}</DialogDescription>
        </DialogHeader>

        {request.mode === 'staging_to_subtask' ? (
          <div className="flex flex-col gap-1.5">
            <Label variant="settings">处理方式</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['append', '补充上下文'],
                  ['queue_after', '排在后面等待'],
                  ['urgent', '直接加急并行']
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSubtaskDropAction(value)}
                  className={cn(
                    'rounded-md border px-2 py-1.5 text-2xs transition-colors',
                    subtaskDropAction === value
                      ? 'border-ring bg-accent text-foreground'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent/50'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {request.showEnginePicker ||
        (request.mode === 'staging_to_subtask' && subtaskDropAction === 'urgent') ? (
          <div className="flex flex-col gap-1.5">
            <Label variant="settings">执行引擎（Agent / 模型 / 档位）</Label>
            <EngineTriplePicker
              catalog={catalog}
              agentPreferences={agentPreferences}
              value={engine}
              onChange={setEngine}
            />
          </div>
        ) : null}

        {request.mode === 'discard_subtask' ? (
          <div className="flex flex-col gap-2.5 rounded-md border border-border bg-muted/25 p-2.5">
            <div className="flex flex-col gap-1">
              <span className="text-2xs font-medium text-foreground">
                工作区改动处置
                {request.dirtyCount ? `（检测到 ${request.dirtyCount} 项未提交改动）` : ''}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['keep', '保留代码（默认）'],
                    ['stash', 'git stash 暂存'],
                    ['discard', '丢弃改动']
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setGitAction(value)}
                    className={cn(
                      'rounded border px-2 py-1 text-3xs transition-colors',
                      gitAction === value
                        ? 'border-ring bg-accent text-foreground'
                        : 'border-border bg-background text-muted-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-2xs font-medium text-foreground">对应会话处置</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['board_only', '仅移出看板（默认）'],
                    ['archive_session', '同时归档会话']
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSessionAction(value)}
                    className={cn(
                      'rounded border px-2 py-1 text-3xs transition-colors',
                      sessionAction === value
                        ? 'border-ring bg-accent text-foreground'
                        : 'border-border bg-background text-muted-foreground'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label variant="settings">补充说明 / 截图（可选，确认后后台异步执行）</Label>
          <RichInputAttachmentBar
            text={note}
            onTextChange={setNote}
            attachments={attachments}
            onAttachmentsChange={setAttachments}
            rows={2}
            onSubmitShortcut={() => void handleConfirm()}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            variant={request.destructive ? 'destructive' : 'default'}
            size="sm"
            disabled={submitting}
            onClick={() => void handleConfirm()}
          >
            {request.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RichConfirmDialog({
  request,
  catalog,
  agentPreferences,
  onClose
}: {
  request: RichConfirmRequest | null
  catalog: readonly AgentCatalogItem[]
  agentPreferences?: AgentVisibilityPreferences
  onClose: () => void
}): React.JSX.Element {
  if (!request) {
    return <Dialog open={false} />
  }
  return (
    <RichConfirmDialogBody
      key={`${request.mode}:${request.title}`}
      request={request}
      catalog={catalog}
      agentPreferences={agentPreferences}
      onClose={onClose}
    />
  )
}
