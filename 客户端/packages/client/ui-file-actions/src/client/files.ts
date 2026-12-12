/** Original-byte reads, native saves, and browser image clipboard conversion. */
import { resolveDragFileName } from '@deepseek-ai/dsh-util-file-drag'
import type { DesktopFileActions, FileActions, FileActionSource, FileSaveResult } from '../types.ts'

async function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => { reject(reader.error) }
    reader.onload = () => { resolve(reader.result as ArrayBuffer) }
    reader.readAsArrayBuffer(blob)
  }))
}

/** Window-local file operations; disposal cancels pending reads and retires download URLs. */
export class BrowserFileActions implements FileActions {
  private readonly lifetime = new AbortController()
  private downloadUrl: string | undefined
  readonly canSaveAs: boolean
  constructor(private readonly desktop: DesktopFileActions | undefined) { this.canSaveAs = desktop !== undefined }

  private async read(source: FileActionSource, signal: AbortSignal): Promise<Blob> {
    signal.throwIfAborted()
    if (source.read !== undefined) {
      const blob = await source.read(signal)
      signal.throwIfAborted()
      return blob
    }
    const url = new URL(source.url, document.baseURI)
    if (!['http:', 'https:', 'blob:', 'data:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported original file source')
    const response = await fetch(url.href, { signal, referrerPolicy: 'no-referrer', credentials: url.origin === location.origin ? 'same-origin' : 'omit' })
    if (!response.ok) throw new Error('Original file unavailable')
    const blob = await response.blob()
    signal.throwIfAborted()
    return blob
  }

  async save(source: FileActionSource, mode: 'download' | 'saveAs', caller?: AbortSignal): Promise<FileSaveResult> {
    const signal = caller === undefined ? this.lifetime.signal : AbortSignal.any([caller, this.lifetime.signal])
    signal.throwIfAborted()
    if (mode === 'saveAs' && this.desktop === undefined) throw new Error('Save as requires Desktop')
    const blob = await this.read(source, signal)
    const mediaType = blob.type || source.mediaType || 'application/octet-stream'
    const name = resolveDragFileName({ name: source.name, mediaType })
    if (this.desktop !== undefined) {
      const bytes = await bytesOf(blob)
      signal.throwIfAborted()
      const result = await this.desktop.save({ bytes, name, mediaType, mode })
      signal.throwIfAborted()
      return result
    }
    signal.throwIfAborted()
    const url = URL.createObjectURL(blob)
    if (this.downloadUrl !== undefined) URL.revokeObjectURL(this.downloadUrl)
    this.downloadUrl = url
    const link = document.createElement('a')
    link.href = url; link.download = name
    try { document.body.append(link); link.click() } finally { link.remove() }
    return { status: 'requested' }
  }

  async copyImage(source: FileActionSource, caller?: AbortSignal): Promise<void> {
    const signal = caller === undefined ? this.lifetime.signal : AbortSignal.any([caller, this.lifetime.signal])
    signal.throwIfAborted()
    const png = this.read(source, signal).then(async blob => {
      if (blob.type === 'image/png') return blob
      const url = URL.createObjectURL(blob)
      try {
        const image = new Image()
        image.src = url
        await image.decode()
        signal.throwIfAborted()
        const { naturalWidth: width, naturalHeight: height } = image
        if (width === 0 || height === 0 || width * height > 16_777_216) throw new Error('Image dimensions exceed clipboard limits')
        const canvas = document.createElement('canvas')
        canvas.width = width; canvas.height = height
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('Image conversion unavailable')
        context.drawImage(image, 0, 0)
        const converted = await new Promise<Blob>((resolve, reject) => { canvas.toBlob(value => { if (value === null) reject(new Error('PNG conversion failed')); else resolve(value) }, 'image/png') })
        signal.throwIfAborted()
        return converted
      } finally { URL.revokeObjectURL(url) }
    })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    signal.throwIfAborted()
  }

  async reveal(path: string): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    if (this.desktop === undefined) throw new Error('Reveal requires Desktop')
    await this.desktop.reveal(path)
  }
  /** Retire this plugin's pending reads and browser download URL. */
  dispose(): void { this.lifetime.abort(); if (this.downloadUrl !== undefined) URL.revokeObjectURL(this.downloadUrl); this.downloadUrl = undefined }
}
