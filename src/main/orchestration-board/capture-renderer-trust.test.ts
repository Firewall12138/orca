import { afterEach, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ webContents: { fromId: () => null } }))
vi.mock('../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: () => '/orca/index.html'
}))
import { isOutsideCaptureRenderer, setOutsideCaptureRendererId } from './capture-renderer-trust'

afterEach(() => {
  setOutsideCaptureRendererId(null)
  vi.unstubAllEnvs()
})

it('grants capture channels only to the pinned internal capture document', () => {
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
  const sender = {
    id: 42,
    isDestroyed: () => false,
    getType: () => 'window' as const,
    getURL: () => 'http://localhost:5173/index.html?surface=orchestration-capture'
  }
  expect(isOutsideCaptureRenderer(sender)).toBe(false)
  setOutsideCaptureRendererId(42)
  expect(isOutsideCaptureRenderer(sender)).toBe(true)
  expect(isOutsideCaptureRenderer({ ...sender, id: 43 })).toBe(false)
  expect(isOutsideCaptureRenderer({ ...sender, isDestroyed: () => true })).toBe(false)
  for (const url of [
    'http://example.com/index.html?surface=orchestration-capture',
    'http://localhost:5173/index.html',
    'http://localhost:5173/other.html?surface=orchestration-capture'
  ]) {
    expect(isOutsideCaptureRenderer({ ...sender, getURL: () => url })).toBe(false)
  }
})
