import { BrowserWindow, clipboard, dialog, nativeImage, type WebContents } from 'electron'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { RichAttachment } from '../../shared/orchestration-board/orchestration-board-types'
import { isTrustedUIRenderer } from '../ipc/ui'
import { readClipboardCopiedFilePaths } from '../window/clipboard/clipboard-copied-file-paths'
import { clipboardFormatSnapshot } from '../window/clipboard/clipboard-formats'
import { readClipboardImagePng } from '../window/clipboard/clipboard-image-save-source'
import { readClipboardImageSource } from '../window/clipboard/clipboard-image-source'
import { buildClipboardImageThumbnail } from '../window/clipboard/clipboard-image-thumbnail'
import { readClipboardPlainText } from '../window/clipboard/clipboard-plain-text-read'
import { openMacFloatingFilePanel } from './macos-floating-panel'
import {
  isOutsideCaptureRenderer,
  withOutsideCaptureModalGuard
} from './orchestration-board-capture-window'
import { boardAttachmentsDir } from './orchestration-board-store'

const MAX_COPY_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_INLINE_PREVIEW_BYTES = 512 * 1024
const MAX_PICKED_FILES = 12
const MAX_CLIPBOARD_FILES = 6

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.webp': 'image/webp'
}

const FILE_MIME_BY_EXT: Record<string, string> = {
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.zip': 'application/zip'
}

const EXPLICIT_RASTER_FORMATS = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export function inferAttachmentMeta(
  nameOrPath: string,
  explicitMimeType?: string
): { kind: 'image' | 'file'; mimeType: string; name: string } {
  const name = basename(nameOrPath.replace(/[\\/]+$/, '')) || 'attachment.bin'
  const ext = extname(name).toLowerCase()
  const normalizedMime = explicitMimeType?.trim().toLowerCase()
  if (normalizedMime?.startsWith('image/')) {
    return { kind: 'image', mimeType: normalizedMime, name }
  }
  const imageMime = IMAGE_MIME_BY_EXT[ext]
  if (imageMime) {
    return { kind: 'image', mimeType: imageMime, name }
  }
  return {
    kind: 'file',
    mimeType: normalizedMime || FILE_MIME_BY_EXT[ext] || 'application/octet-stream',
    name
  }
}

function buildPreviewDataUrl(buffer: Buffer, mimeType: string): string | undefined {
  try {
    const image = nativeImage.createFromBuffer(buffer)
    const thumbnail = buildClipboardImageThumbnail(image)
    if (thumbnail?.dataUrl) {
      return thumbnail.dataUrl
    }
  } catch {
    // Fall back to direct inline data URL for small vector/non-native formats such as SVG.
  }
  if (buffer.byteLength <= MAX_INLINE_PREVIEW_BYTES) {
    return `data:${mimeType};base64,${buffer.toString('base64')}`
  }
  return undefined
}

export async function saveAttachmentBuffer(input: {
  name: string
  mimeType?: string
  buffer: Buffer
  kind?: 'image' | 'file'
}): Promise<RichAttachment> {
  const inferred = inferAttachmentMeta(input.name, input.mimeType)
  const kind = input.kind ?? inferred.kind
  const mimeType = input.mimeType?.trim() || inferred.mimeType
  const displayName = input.name.trim() || inferred.name
  await mkdir(boardAttachmentsDir(), { recursive: true })
  const safeName = displayName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'attachment.bin'
  const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const targetPath = join(boardAttachmentsDir(), `${id}-${safeName}`)
  await writeFile(targetPath, input.buffer)
  const previewDataUrl = kind === 'image' ? buildPreviewDataUrl(input.buffer, mimeType) : undefined
  return {
    id,
    kind,
    name: displayName,
    mimeType,
    path: targetPath,
    ...(previewDataUrl ? { previewDataUrl } : {}),
    sizeBytes: input.buffer.byteLength
  }
}

export async function saveAttachmentFromPath(filePath: string): Promise<RichAttachment | null> {
  const trimmed = filePath.trim()
  if (!trimmed) {
    return null
  }
  try {
    const info = await stat(trimmed)
    const inferred = inferAttachmentMeta(trimmed)
    if (info.isFile() && inferred.kind === 'image' && info.size <= MAX_COPY_IMAGE_BYTES) {
      const buffer = await readFile(trimmed)
      return await saveAttachmentBuffer({
        name: inferred.name,
        mimeType: inferred.mimeType,
        buffer,
        kind: 'image'
      })
    }
    return {
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      kind: info.isDirectory() ? 'file' : inferred.kind,
      name: inferred.name,
      mimeType: info.isDirectory() ? 'inode/directory' : inferred.mimeType,
      path: trimmed,
      sizeBytes: info.isFile() ? info.size : undefined
    }
  } catch {
    return null
  }
}

function assertAuthorizedBoardSender(sender: WebContents): void {
  if (!isTrustedUIRenderer(sender) && !isOutsideCaptureRenderer(sender)) {
    throw new Error('Unauthorized orchestration board IPC sender')
  }
}

async function openAttachmentPathsForSender(sender: WebContents): Promise<string[]> {
  const options: Electron.OpenDialogOptions = {
    title: '选择附件',
    properties: ['openFile', 'multiSelections']
  }
  if (isOutsideCaptureRenderer(sender)) {
    return withOutsideCaptureModalGuard(async (captureWin) => {
      if (process.platform === 'darwin') {
        const nativePaths = await openMacFloatingFilePanel(captureWin, options.title)
        if (nativePaths !== null) {
          return nativePaths
        }
      }
      const res = await dialog.showOpenDialog(options)
      return res.canceled ? [] : res.filePaths
    })
  }
  const parent = BrowserWindow.fromWebContents(sender)
  const res =
    parent && !parent.isDestroyed()
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
  return res.canceled ? [] : res.filePaths
}

export async function pickOrchestrationAttachments(sender: WebContents): Promise<RichAttachment[]> {
  assertAuthorizedBoardSender(sender)
  const paths = await openAttachmentPathsForSender(sender)
  const saved: RichAttachment[] = []
  for (const filePath of paths.slice(0, MAX_PICKED_FILES)) {
    const item = await saveAttachmentFromPath(filePath)
    if (item) {
      saved.push(item)
    }
  }
  return saved
}

export async function readOrchestrationClipboard(
  sender: WebContents,
  options?: { plainTextOnly?: boolean }
): Promise<{ text: string; attachments: RichAttachment[] }> {
  assertAuthorizedBoardSender(sender)
  const reader = clipboardFormatSnapshot()
  if (options?.plainTextOnly) {
    const text = await readClipboardPlainText({
      ...reader,
      readText: () => clipboard.readText()
    })
    return { text, attachments: [] }
  }

  const copiedFilePaths = await readClipboardCopiedFilePaths(reader)
  if (copiedFilePaths.length > 0) {
    const attachments: RichAttachment[] = []
    for (const filePath of copiedFilePaths.slice(0, MAX_CLIPBOARD_FILES)) {
      const item = await saveAttachmentFromPath(filePath)
      if (item) {
        attachments.push(item)
      }
    }
    if (attachments.length > 0) {
      return { text: '', attachments }
    }
  }

  const text = await readClipboardPlainText({
    ...reader,
    readText: () => clipboard.readText()
  })

  const formats = await reader.availableFormats()
  const hasExplicitRaster = formats.some((format) => EXPLICIT_RASTER_FORMATS.has(format))
  const hasRtf = formats.includes('text/rtf')
  const shouldReadImage = !text || (hasExplicitRaster && !hasRtf)

  if (shouldReadImage) {
    try {
      const source = await readClipboardImageSource(reader)
      if (source) {
        const pngBuffer = await readClipboardImagePng()
        if (pngBuffer && pngBuffer.byteLength > 0) {
          const att = await saveAttachmentBuffer({
            name: `pasted-image-${Date.now().toString(36)}.png`,
            mimeType: 'image/png',
            buffer: pngBuffer,
            kind: 'image'
          })
          return { text, attachments: [att] }
        }
      }
    } catch {
      // Ignore unreadable image clipboard payloads when text is still usable.
    }
  }

  return { text, attachments: [] }
}
