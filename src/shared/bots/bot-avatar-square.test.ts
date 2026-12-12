// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  BOT_AVATAR_TOO_BUSY,
  clampBotAvatarCropOffset,
  computeBotAvatarCropRect,
  fitBotAvatarPng
} from './bot-avatar-square'

const made: HTMLCanvasElement[] = []
let square: HTMLCanvasElement

beforeEach(() => {
  square = document.createElement('canvas')
  square.width = square.height = 512
  made.length = 0
  const createElement = document.createElement.bind(document)
  // An own property shadows Document.prototype.createElement; deleting it restores the original.
  Object.defineProperty(document, 'createElement', {
    configurable: true,
    value: (tag: string) => {
      const element = createElement(tag)
      if (element instanceof HTMLCanvasElement) {
        made.push(element)
      }
      return element
    }
  })
})
afterEach(() => {
  Reflect.deleteProperty(document, 'createElement')
})

it('softens a picture over the limit until it fits, then releases its canvases', async () => {
  const fitted = await fitBotAvatarPng(square, (c) => (c === square ? 'A'.repeat(11) : 'B'), 10)
  expect(fitted).toBe('B')
  expect(made.length).toBeGreaterThan(0)
  expect(made.every((c) => c.width === 0 && c.height === 0)).toBe(true)
})

it('gives up with a busy-picture error when no detail fits', async () => {
  await expect(fitBotAvatarPng(square, () => 'A'.repeat(11), 10)).rejects.toThrow(
    BOT_AVATAR_TOO_BUSY
  )
})

it('keeps cropped source rectangles strictly inside portrait and landscape bounds across pan and zoom', () => {
  const portraitTop = computeBotAvatarCropRect({
    naturalWidth: 800,
    naturalHeight: 1600,
    viewportSize: 256,
    zoom: 1,
    offset: { x: 999, y: 999 }
  })
  expect(portraitTop).toEqual({ sx: 0, sy: 0, sSize: 800 })

  const portraitBottom = computeBotAvatarCropRect({
    naturalWidth: 800,
    naturalHeight: 1600,
    viewportSize: 256,
    zoom: 2,
    offset: { x: -999, y: -999 }
  })
  expect(portraitBottom).toEqual({ sx: 400, sy: 1200, sSize: 400 })

  const clamped = clampBotAvatarCropOffset({
    naturalWidth: 1000,
    naturalHeight: 500,
    viewportSize: 250,
    zoom: 1,
    offset: { x: 500, y: 500 }
  })
  expect(clamped).toEqual({ x: 125, y: 0 })
})
