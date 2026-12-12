import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tempRoot = ''
let trustedSender = false
let captureSender = false
let clipboardText = ''
let clipboardFormats: string[] = []
let copiedFilePaths: string[] = []
let clipboardImagePng: Buffer | null = null

// Valid 1x1 PNG buffer.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
  clipboard: { readText: () => clipboardText },
  dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) },
  nativeImage: {
    createFromBuffer: vi.fn((buf: Buffer) => ({
      isEmpty: () => buf.byteLength === 0,
      getSize: () => ({ width: 1, height: 1 }),
      resize: () => ({ toDataURL: () => 'data:image/png;base64,thumb' }),
      toDataURL: () => 'data:image/png;base64,thumb'
    }))
  }
}))

vi.mock('../ipc/ui', () => ({
  isTrustedUIRenderer: () => trustedSender
}))

vi.mock('./orchestration-board-capture-window', () => ({
  isOutsideCaptureRenderer: () => captureSender,
  withOutsideCaptureModalGuard: async <T>(task: (win: null) => Promise<T>) => task(null)
}))

vi.mock('./macos-floating-panel', () => ({
  openMacFloatingFilePanel: vi.fn(async () => null)
}))

vi.mock('./orchestration-board-store', () => ({
  boardAttachmentsDir: () => join(tempRoot, 'attachments')
}))

vi.mock('../window/clipboard/clipboard-formats', () => ({
  clipboardFormatSnapshot: () => ({
    availableFormats: async () => clipboardFormats,
    has: async (format: string) => clipboardFormats.includes(format),
    readBuffer: async () => Buffer.alloc(0),
    readHtml: async () => '',
    readRtf: async () => '',
    readText: async () => clipboardText
  })
}))

vi.mock('../window/clipboard/clipboard-copied-file-paths', () => ({
  readClipboardCopiedFilePaths: async () => copiedFilePaths
}))

vi.mock('../window/clipboard/clipboard-plain-text-read', () => ({
  readClipboardPlainText: async () => clipboardText
}))

vi.mock('../window/clipboard/clipboard-image-source', () => ({
  readClipboardImageSource: async () =>
    clipboardImagePng ? { kind: 'native', windowsFileFormats: null } : null
}))

vi.mock('../window/clipboard/clipboard-image-save-source', () => ({
  readClipboardImagePng: async () => clipboardImagePng
}))

import {
  inferAttachmentMeta,
  pickOrchestrationAttachments,
  readOrchestrationClipboard,
  saveAttachmentFromPath
} from './orchestration-board-attachments'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sender trust predicates are mocked directly.
const fakeSender = {} as Electron.WebContents

describe('orchestration-board-attachments', () => {
  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'orca-orch-att-'))
    trustedSender = true
    captureSender = false
    clipboardText = ''
    clipboardFormats = []
    copiedFilePaths = []
    clipboardImagePng = null
  })

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true })
  })

  it('rejects unauthorized IPC senders for picker and clipboard reads', async () => {
    trustedSender = false
    captureSender = false
    await expect(pickOrchestrationAttachments(fakeSender)).rejects.toThrow(
      'Unauthorized orchestration board IPC sender'
    )
    await expect(readOrchestrationClipboard(fakeSender)).rejects.toThrow(
      'Unauthorized orchestration board IPC sender'
    )
  })

  it('infers image and file metadata from extensions and explicit MIME types', () => {
    expect(inferAttachmentMeta('/tmp/Snipaste_1.png')).toEqual({
      kind: 'image',
      mimeType: 'image/png',
      name: 'Snipaste_1.png'
    })
    expect(inferAttachmentMeta('/tmp/design.heic')).toEqual({
      kind: 'image',
      mimeType: 'image/heic',
      name: 'design.heic'
    })
    expect(inferAttachmentMeta('/tmp/review-erd.md')).toEqual({
      kind: 'file',
      mimeType: 'text/markdown',
      name: 'review-erd.md'
    })
    expect(inferAttachmentMeta('/tmp/blob', 'image/webp')).toEqual({
      kind: 'image',
      mimeType: 'image/webp',
      name: 'blob'
    })
  })

  it('persists picked images into board attachments dir while keeping native paths for files', async () => {
    const imgPath = join(tempRoot, 'shot.png')
    const docPath = join(tempRoot, 'spec.md')
    await writeFile(imgPath, TINY_PNG)
    await writeFile(docPath, '# Spec\n')

    const imgAtt = await saveAttachmentFromPath(imgPath)
    expect(imgAtt?.kind).toBe('image')
    expect(imgAtt?.previewDataUrl).toBe('data:image/png;base64,thumb')
    expect(imgAtt?.path?.startsWith(join(tempRoot, 'attachments'))).toBe(true)
    expect((await stat(imgAtt!.path!)).size).toBe(TINY_PNG.byteLength)

    const docAtt = await saveAttachmentFromPath(docPath)
    expect(docAtt?.kind).toBe('file')
    expect(docAtt?.path).toBe(docPath)
    expect(docAtt?.sizeBytes).toBe(7)

    expect(await saveAttachmentFromPath(join(tempRoot, 'missing.txt'))).toBeNull()
  })

  it('reads copied files without echoing their filename as text', async () => {
    trustedSender = false
    captureSender = true
    const pdfPath = join(tempRoot, 'report.pdf')
    await writeFile(pdfPath, 'PDF-DATA')
    copiedFilePaths = [pdfPath]
    clipboardText = 'report.pdf'

    const res = await readOrchestrationClipboard(fakeSender)
    expect(res.text).toBe('')
    expect(res.attachments).toHaveLength(1)
    expect(res.attachments[0]?.path).toBe(pdfPath)
    expect(res.attachments[0]?.mimeType).toBe('application/pdf')
  })

  it('saves screenshot images on image-only clipboards and respects plainTextOnly', async () => {
    trustedSender = false
    captureSender = true
    clipboardImagePng = TINY_PNG
    clipboardFormats = ['image/png']

    const imageRes = await readOrchestrationClipboard(fakeSender)
    expect(imageRes.text).toBe('')
    expect(imageRes.attachments).toHaveLength(1)
    expect(imageRes.attachments[0]?.kind).toBe('image')
    expect(imageRes.attachments[0]?.previewDataUrl).toBe('data:image/png;base64,thumb')

    clipboardText = 'plain text only'
    const plainRes = await readOrchestrationClipboard(fakeSender, { plainTextOnly: true })
    expect(plainRes).toEqual({ text: 'plain text only', attachments: [] })
  })

  it('skips spurious RTF image renditions beside text, but keeps explicit raster images', async () => {
    clipboardText = 'formatted paragraph'
    clipboardImagePng = TINY_PNG
    clipboardFormats = ['text/plain', 'text/rtf', 'image/png']

    const rtfRes = await readOrchestrationClipboard(fakeSender)
    expect(rtfRes.text).toBe('formatted paragraph')
    expect(rtfRes.attachments).toHaveLength(0)

    clipboardFormats = ['text/plain', 'image/png']
    const mixedRes = await readOrchestrationClipboard(fakeSender)
    expect(mixedRes.text).toBe('formatted paragraph')
    expect(mixedRes.attachments).toHaveLength(1)
    expect(mixedRes.attachments[0]?.kind).toBe('image')
  })
})
