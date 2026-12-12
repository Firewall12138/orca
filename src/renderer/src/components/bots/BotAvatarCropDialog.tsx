import React, { useEffect, useMemo, useRef, useState } from 'react'
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Slider } from '@/components/ui/slider'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOT_AVATAR_MAX_ZOOM,
  BOT_AVATAR_MIN_ZOOM,
  clampBotAvatarCropOffset,
  computeBotAvatarCropRect,
  type BotAvatarCropOffset
} from '../../../../shared/bots/bot-avatar-square'
import { avatarPngFromCropSource, type PreparedAvatarCropSource } from './bot-avatar-intake'

const VIEWPORT_SIZE = 256
const ZOOM_STEP = 0.05

function AvatarCropPreview({
  url,
  size,
  drawWidth,
  drawHeight,
  offset,
  roundedClassName
}: {
  url: string
  size: number
  drawWidth: number
  drawHeight: number
  offset: BotAvatarCropOffset
  roundedClassName: string
}): React.JSX.Element {
  const ratio = size / VIEWPORT_SIZE
  return (
    <div
      style={{ width: size, height: size }}
      className={`relative overflow-hidden border border-border bg-muted shadow-xs ${roundedClassName}`}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        style={{
          width: drawWidth * ratio,
          height: drawHeight * ratio,
          transform: `translate(-50%, -50%) translate(${offset.x * ratio}px, ${offset.y * ratio}px)`
        }}
        className="pointer-events-none absolute top-1/2 left-1/2 max-w-none max-h-none select-none"
      />
    </div>
  )
}

function BotAvatarCropDialogBody({
  source,
  onCancel,
  onConfirm
}: {
  source: PreparedAvatarCropSource
  onCancel: () => void
  onConfirm: (png: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const url = useMemo(() => URL.createObjectURL(source.blob), [source.blob])
  const [zoom, setZoom] = useState(BOT_AVATAR_MIN_ZOOM)
  const [offset, setOffset] = useState<BotAvatarCropOffset>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const dragStartRef = useRef<{
    pointerId: number
    clientX: number
    clientY: number
    startOffset: BotAvatarCropOffset
  } | null>(null)

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(url)
    }
  }, [url])

  const shortSide = Math.max(1, Math.min(source.width, source.height))
  const scale = (VIEWPORT_SIZE / shortSide) * zoom
  const drawWidth = source.width * scale
  const drawHeight = source.height * scale

  const applyZoom = (nextZoomRaw: number) => {
    const nextZoom = Math.min(Math.max(nextZoomRaw, BOT_AVATAR_MIN_ZOOM), BOT_AVATAR_MAX_ZOOM)
    const factor = nextZoom / zoom
    setZoom(nextZoom)
    setOffset((prev) =>
      clampBotAvatarCropOffset({
        naturalWidth: source.width,
        naturalHeight: source.height,
        viewportSize: VIEWPORT_SIZE,
        zoom: nextZoom,
        offset: { x: prev.x * factor, y: prev.y * factor }
      })
    )
  }

  const handleReset = () => {
    setZoom(BOT_AVATAR_MIN_ZOOM)
    setOffset({ x: 0, y: 0 })
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      startOffset: offset
    }
    setDragging(true)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - drag.clientX
    const dy = event.clientY - drag.clientY
    setOffset(
      clampBotAvatarCropOffset({
        naturalWidth: source.width,
        naturalHeight: source.height,
        viewportSize: VIEWPORT_SIZE,
        zoom,
        offset: { x: drag.startOffset.x + dx, y: drag.startOffset.y + dy }
      })
    )
  }

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    dragStartRef.current = null
    setDragging(false)
  }

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.12 : -0.12
    applyZoom(zoom + delta)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 12 : 4
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') {
      dx = -step
    } else if (event.key === 'ArrowRight') {
      dx = step
    } else if (event.key === 'ArrowUp') {
      dy = -step
    } else if (event.key === 'ArrowDown') {
      dy = step
    } else {
      return
    }
    event.preventDefault()
    setOffset((prev) =>
      clampBotAvatarCropOffset({
        naturalWidth: source.width,
        naturalHeight: source.height,
        viewportSize: VIEWPORT_SIZE,
        zoom,
        offset: { x: prev.x + dx, y: prev.y + dy }
      })
    )
  }

  const handleConfirm = async () => {
    setSaving(true)
    try {
      const rect = computeBotAvatarCropRect({
        naturalWidth: source.width,
        naturalHeight: source.height,
        viewportSize: VIEWPORT_SIZE,
        zoom,
        offset
      })
      const png = await avatarPngFromCropSource(source.blob, rect)
      onConfirm(png)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onCancel() : undefined)}>
      <DialogContent size="form" showCloseButton busy={saving} className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t('bots.avatar.crop.title', 'Crop picture')}</DialogTitle>
          <DialogDescription>
            {t(
              'bots.avatar.crop.description',
              'Drag to reposition, scroll or use the slider to zoom.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          <div
            role="application"
            tabIndex={0}
            aria-label={t('bots.avatar.crop.canvasLabel', 'Avatar crop frame')}
            style={{ width: VIEWPORT_SIZE, height: VIEWPORT_SIZE }}
            className={`relative shrink-0 touch-none overflow-hidden rounded-xl border border-border bg-black/85 select-none outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onWheel={handleWheel}
            onKeyDown={handleKeyDown}
          >
            {url ? (
              <img
                src={url}
                alt=""
                draggable={false}
                style={{
                  width: drawWidth,
                  height: drawHeight,
                  transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)`
                }}
                className="pointer-events-none absolute top-1/2 left-1/2 max-w-none max-h-none select-none"
              />
            ) : null}
            {/* Rounded-square mask preview matching Orca's bot avatar silhouette plus subtle rule-of-thirds guides. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-[22%] shadow-[0_0_0_999px_rgba(0,0,0,0.42)] ring-1 ring-white/75"
            />
            <div aria-hidden className="pointer-events-none absolute inset-0">
              <div className="absolute top-1/3 right-0 left-0 h-px bg-white/20" />
              <div className="absolute top-2/3 right-0 left-0 h-px bg-white/20" />
              <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/20" />
              <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/20" />
            </div>
          </div>

          <div className="flex w-full flex-row items-center justify-center gap-4 sm:w-auto sm:flex-col sm:items-center sm:pt-1">
            <span className="text-2xs font-medium text-muted-foreground">
              {t('bots.avatar.crop.preview', 'Preview')}
            </span>
            {url ? (
              <>
                <AvatarCropPreview
                  url={url}
                  size={72}
                  drawWidth={drawWidth}
                  drawHeight={drawHeight}
                  offset={offset}
                  roundedClassName="rounded-[18px]"
                />
                <AvatarCropPreview
                  url={url}
                  size={36}
                  drawWidth={drawWidth}
                  drawHeight={drawHeight}
                  offset={offset}
                  roundedClassName="rounded-[9px]"
                />
              </>
            ) : null}
            <span className="font-mono text-2xs text-muted-foreground">
              {Math.round(zoom * 100)}%
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('bots.avatar.crop.zoomOut', 'Zoom out')}
            disabled={zoom <= BOT_AVATAR_MIN_ZOOM}
            onClick={() => applyZoom(zoom - 0.2)}
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <Slider
            min={BOT_AVATAR_MIN_ZOOM}
            max={BOT_AVATAR_MAX_ZOOM}
            step={ZOOM_STEP}
            value={[zoom]}
            thumbLabels={[t('bots.avatar.crop.zoom', 'Zoom')]}
            onValueChange={(vals) => {
              const next = vals[0]
              if (typeof next === 'number') {
                applyZoom(next)
              }
            }}
            className="flex-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('bots.avatar.crop.zoomIn', 'Zoom in')}
            disabled={zoom >= BOT_AVATAR_MAX_ZOOM}
            onClick={() => applyZoom(zoom + 0.2)}
          >
            <ZoomIn className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={zoom === BOT_AVATAR_MIN_ZOOM && offset.x === 0 && offset.y === 0}
            onClick={handleReset}
          >
            <RotateCcw className="size-3" />
            {t('bots.avatar.crop.reset', 'Reset')}
          </Button>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>
            {t('bots.avatar.crop.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={saving || !url}
            onClick={() => void handleConfirm()}
          >
            {t('bots.avatar.crop.apply', 'Apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BotAvatarCropDialog({
  source,
  onCancel,
  onConfirm
}: {
  source: PreparedAvatarCropSource | null
  onCancel: () => void
  onConfirm: (png: string) => void
}): React.JSX.Element | null {
  if (!source) {
    return null
  }
  return <BotAvatarCropDialogBody source={source} onCancel={onCancel} onConfirm={onConfirm} />
}
