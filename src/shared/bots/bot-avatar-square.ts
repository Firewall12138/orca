// An uploaded picture, cropped square from its center and scaled to Slack's 512 px. DOM only: the desktop's
// renderer and the phone's page draw it on a canvas.
import { BOT_AVATAR_SIZE, MIN_BOT_AVATAR_SOURCE_SIDE } from '../bot-avatar'
import {
  CLIPBOARD_IMAGE_TOO_LARGE_ERROR,
  encodeClipboardImageWithinLimit
} from '../clipboard/clipboard-image'

export const BOT_AVATAR_TOO_SMALL = 'bot_avatar_too_small'
export const BOT_AVATAR_TOO_BUSY = 'bot_avatar_too_busy'
export const BOT_AVATAR_MIN_ZOOM = 1
export const BOT_AVATAR_MAX_ZOOM = 4

export type BotAvatarCropRect = {
  sx: number
  sy: number
  sSize: number
}

export type BotAvatarCropOffset = {
  x: number
  y: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Clamps a viewport-pixel pan offset so the source image always covers the square crop frame. */
export function clampBotAvatarCropOffset(input: {
  naturalWidth: number
  naturalHeight: number
  viewportSize: number
  zoom: number
  offset: BotAvatarCropOffset
}): BotAvatarCropOffset {
  const shortSide = Math.min(input.naturalWidth, input.naturalHeight)
  if (shortSide <= 0 || input.viewportSize <= 0) {
    return { x: 0, y: 0 }
  }
  const zoom = clamp(input.zoom, BOT_AVATAR_MIN_ZOOM, BOT_AVATAR_MAX_ZOOM)
  const scale = (input.viewportSize / shortSide) * zoom
  const maxX = Math.max(0, (input.naturalWidth * scale - input.viewportSize) / 2)
  const maxY = Math.max(0, (input.naturalHeight * scale - input.viewportSize) / 2)
  return {
    x: clamp(input.offset.x, -maxX, maxX),
    y: clamp(input.offset.y, -maxY, maxY)
  }
}

/** Converts viewport pan/zoom state into an exact square source rectangle inside the original image. */
export function computeBotAvatarCropRect(input: {
  naturalWidth: number
  naturalHeight: number
  viewportSize: number
  zoom: number
  offset: BotAvatarCropOffset
}): BotAvatarCropRect {
  const shortSide = Math.min(input.naturalWidth, input.naturalHeight)
  const zoom = clamp(input.zoom, BOT_AVATAR_MIN_ZOOM, BOT_AVATAR_MAX_ZOOM)
  const clamped = clampBotAvatarCropOffset({ ...input, zoom })
  const scale = (input.viewportSize / shortSide) * zoom
  const sSize = shortSide / zoom
  const left = (input.viewportSize - input.naturalWidth * scale) / 2 + clamped.x
  const top = (input.viewportSize - input.naturalHeight * scale) / 2 + clamped.y
  return {
    sx: clamp(-left / scale, 0, Math.max(0, input.naturalWidth - sSize)),
    sy: clamp(-top / scale, 0, Math.max(0, input.naturalHeight - sSize)),
    sSize
  }
}

/** The picture drawn on a new 512 px canvas; throws BOT_AVATAR_TOO_SMALL under 128 px on its short side. */
export function drawSquareBotAvatar(
  source: CanvasImageSource,
  width: number,
  height: number,
  crop?: BotAvatarCropRect
): CanvasRenderingContext2D {
  const side = Math.min(width, height)
  if (side < MIN_BOT_AVATAR_SOURCE_SIDE) {
    throw new Error(BOT_AVATAR_TOO_SMALL)
  }
  const canvas = document.createElement('canvas')
  canvas.width = BOT_AVATAR_SIZE
  canvas.height = BOT_AVATAR_SIZE
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('bot_avatar_invalid')
  }
  const sSize = crop ? clamp(crop.sSize, 1, side) : side
  const sx = crop ? clamp(crop.sx, 0, Math.max(0, width - sSize)) : (width - side) / 2
  const sy = crop ? clamp(crop.sy, 0, Math.max(0, height - sSize)) : (height - side) / 2
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, sx, sy, sSize, sSize, 0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
  return context
}

type EncodePng = (canvas: HTMLCanvasElement) => string | Promise<string>

/** `square` drawn at `detail` px and back up to its own size, as base64 PNG. */
async function softenedBotAvatarPng(
  square: HTMLCanvasElement,
  detail: number,
  encode: EncodePng
): Promise<string> {
  if (detail >= square.width) {
    return encode(square)
  }
  const small = document.createElement('canvas')
  const canvas = document.createElement('canvas')
  try {
    small.width = detail
    small.height = detail
    small.getContext('2d')?.drawImage(square, 0, 0, detail, detail)
    canvas.width = square.width
    canvas.height = square.height
    const context = canvas.getContext('2d')
    if (context) {
      // Whole pixels repeat, which PNG packs small; a smoothed upscale stays as large as the photo.
      context.imageSmoothingEnabled = false
      context.drawImage(small, 0, 0, square.width, square.height)
    }
    return await encode(canvas)
  } finally {
    small.width = small.height = 0
    canvas.width = canvas.height = 0
  }
}

/** The 512 px `square` as base64 PNG within `maxBase64Chars`, softened only when its own PNG is larger.
 *  It stays 512 px, the least a host takes; throws BOT_AVATAR_TOO_BUSY when no detail fits. */
export async function fitBotAvatarPng(
  square: HTMLCanvasElement,
  encode: EncodePng,
  maxBase64Chars: number
): Promise<string> {
  try {
    return await encodeClipboardImageWithinLimit(
      { width: square.width, height: square.height },
      (size) => softenedBotAvatarPng(square, size.width, encode),
      (base64) => base64.length,
      maxBase64Chars
    )
  } catch (error) {
    throw error instanceof Error && error.message === CLIPBOARD_IMAGE_TOO_LARGE_ERROR
      ? new Error(BOT_AVATAR_TOO_BUSY)
      : error
  }
}
