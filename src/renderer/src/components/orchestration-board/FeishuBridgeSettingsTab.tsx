import { Loader2, QrCode, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import type {
  FeishuBridgeSettings,
  FeishuQrStartResult,
  OrchestrationBoardState
} from '../../../../shared/orchestration-board/orchestration-board-types'

type FeishuBridgeSettingsTabProps = {
  feishu: FeishuBridgeSettings
  onStateUpdated: (next: OrchestrationBoardState) => void
}

export function FeishuBridgeSettingsTab({
  feishu,
  onStateUpdated
}: FeishuBridgeSettingsTabProps): React.JSX.Element {
  const [enabled, setEnabled] = useState(feishu.enabled)
  const [region, setRegion] = useState<'feishu' | 'lark'>(feishu.region)
  const [appId, setAppId] = useState(feishu.appId)
  const [appSecret, setAppSecret] = useState('')
  const [defaultRoute, setDefaultRoute] = useState<'staging' | 'miku'>(feishu.defaultRoute)
  const [allowedChats, setAllowedChats] = useState(feishu.allowedChatIds.join(', '))
  const [allowedSenders, setAllowedSenders] = useState(feishu.allowedSenderOpenIds.join(', '))
  const [saving, setSaving] = useState(false)
  const [qrState, setQrState] = useState<FeishuQrStartResult | null>(null)
  const [qrStatus, setQrStatus] = useState('')
  const [startingQr, setStartingQr] = useState(false)

  useEffect(() => {
    if (!qrState) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const poll = async () => {
      if (stopped) {
        return
      }
      const res = await window.api.orchestrationBoard.feishuPollQr(qrState.sessionId)
      if (stopped) {
        return
      }
      if (res.status === 'pending') {
        setQrStatus('等待手机飞书扫码确认创建机器人...')
        timer = setTimeout(() => void poll(), Math.max(2, res.nextIntervalSec) * 1000)
        return
      }
      if (res.status === 'completed') {
        setQrState(null)
        setQrStatus('')
        const refreshed = await window.api.orchestrationBoard.getState()
        onStateUpdated(refreshed)
        toast.success(`飞书机器人 ${res.botName} (${res.appId}) 已自动创建并连接`)
        return
      }
      setQrState(null)
      setQrStatus(res.message || '二维码已过期或取消，请重试')
    }
    timer = setTimeout(() => void poll(), Math.max(2, qrState.intervalSec) * 1000)
    return () => {
      stopped = true
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [onStateUpdated, qrState])

  const handleStartQr = async () => {
    setStartingQr(true)
    setQrStatus('')
    try {
      const started = await window.api.orchestrationBoard.feishuStartQr({
        region: 'feishu',
        botName: 'Miku Orca'
      })
      setQrState(started)
      setQrStatus('请使用手机飞书扫一扫完成 15 秒自动建应用')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '生成飞书创建二维码失败')
    } finally {
      setStartingQr(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const next = await window.api.orchestrationBoard.feishuSaveConfig({
        enabled,
        region,
        appId,
        appSecret: appSecret.trim() || undefined,
        defaultRoute,
        allowedChatIds: allowedChats
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        allowedSenderOpenIds: allowedSenders
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      })
      setAppSecret('')
      onStateUpdated(next)
      toast.success('飞书桥接配置已保存（App Secret 已通过系统钥匙串加密）')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="scrollbar-sleek flex max-h-[54vh] flex-col gap-3.5 overflow-y-auto pr-1">
      <div className="flex items-center justify-between rounded-lg border border-border bg-muted/25 p-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-foreground">原生飞书派单桥接</span>
            <Badge variant={feishu.wsState === 'connected' ? 'success' : 'compactMuted'}>
              {feishu.wsState === 'connected'
                ? `已连接 · ${feishu.botName || feishu.appId}`
                : feishu.wsState === 'connecting' || feishu.wsState === 'reconnecting'
                  ? '连接中'
                  : feishu.wsState === 'error'
                    ? '连接异常'
                    : '未连接'}
            </Badge>
          </div>
          <p className="text-2xs text-muted-foreground">
            支持群 @ 派单、私聊合并转发与截图自动入收件箱，并可从任务详情一键回原飞书话题。
          </p>
          {feishu.lastError ? (
            <p className="text-2xs text-destructive">{feishu.lastError}</p>
          ) : null}
        </div>
        <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="启用飞书桥接" />
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">
            扫码一键创建飞书机器人（推荐）
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={startingQr}
            onClick={() => void handleStartQr()}
          >
            {startingQr ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <QrCode className="size-3" />
            )}
            {qrState ? '刷新二维码' : '生成创建二维码'}
          </Button>
        </div>
        {qrState ? (
          <div className="flex items-center gap-4 rounded-md border border-border/70 bg-muted/20 p-3">
            <img
              src={qrState.qrSvgDataUrl}
              alt="飞书一键建应用二维码"
              className="size-32 rounded-md border border-border bg-white p-1.5"
            />
            <div className="flex flex-col gap-1 text-2xs text-muted-foreground">
              <span className="font-medium text-foreground">{qrStatus}</span>
              <span>自动申请消息、图片与话题权限并加密写入本机安全存储。</span>
            </div>
          </div>
        ) : qrStatus ? (
          <p className="text-2xs text-muted-foreground">{qrStatus}</p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex flex-col gap-1">
          <Label variant="settings">区域</Label>
          <Select value={region} onValueChange={(v) => setRegion(v as 'feishu' | 'lark')}>
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="feishu">飞书（中国大陆）</SelectItem>
              <SelectItem value="lark">Lark（国际版）</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label variant="settings">默认入站路由</Label>
          <Select
            value={defaultRoute}
            onValueChange={(v) => setDefaultRoute(v as 'staging' | 'miku')}
          >
            <SelectTrigger size="sm" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="staging">先落待办收件箱（推荐）</SelectItem>
              <SelectItem value="miku">直交自动调度（按角色绑定派单）</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label variant="settings">App ID</Label>
          <Input
            value={appId}
            variant="code"
            density="compact"
            placeholder="cli_a1b2c3d4e5f60001"
            onChange={(event) => setAppId(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label variant="settings">
            App Secret {feishu.hasSecret ? '（已加密保存，留空不改）' : ''}
          </Label>
          <Input
            type="password"
            value={appSecret}
            variant="code"
            density="compact"
            placeholder={feishu.hasSecret ? '••••••••' : '输入 App Secret'}
            onChange={(event) => setAppSecret(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label variant="settings">允许群 Chat ID（仅限群聊，逗号分隔，空=不限）</Label>
          <Input
            value={allowedChats}
            variant="code"
            density="compact"
            placeholder="oc_xxx, oc_yyy"
            onChange={(event) => setAllowedChats(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label variant="settings">允许发送人 Open ID（空=不限）</Label>
          <Input
            value={allowedSenders}
            variant="code"
            density="compact"
            placeholder="ou_xxx"
            onChange={(event) => setAllowedSenders(event.target.value)}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving ? <RefreshCw className="size-3.5 animate-spin" /> : null}
          保存并应用连接
        </Button>
      </div>

      {feishu.recentInbound.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border pt-2.5">
          <span className="text-2xs font-medium text-muted-foreground">最近飞书入站</span>
          {feishu.recentInbound.slice(0, 5).map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded border border-border/60 bg-muted/20 px-2 py-1 text-2xs"
            >
              <span className="truncate text-foreground">{item.preview}</span>
              <Badge variant="compactMuted" className="shrink-0">
                {item.routedTo === 'miku' ? '直派 Miku' : '待分拣'}
              </Badge>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
