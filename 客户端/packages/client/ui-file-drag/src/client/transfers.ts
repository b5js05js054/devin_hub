/** Authorized original-file preparation; native startup never rewrites the composer's token. */
import { FILE_DRAG_TOKEN_TYPE, resolveDragFileName, type DesktopFileDrag, type FileDragHandle, type FileDragRequestId } from '@deepseek-ai/dsh-util-file-drag'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { FileDragSource, PreparedFileDrag } from '../types.ts'

async function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
  return new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => { resolve(reader.result as ArrayBuffer) }; reader.onerror = () => { reject(reader.error) }; reader.readAsArrayBuffer(blob)
  }))
}

/** Window-local native preparations and browser original-file tokens. */
export class FileTransfers {
  private readonly lifetime = new AbortController()
  private readonly prepared = new Set<() => void>()
  private active: { token: string; file: File; end: () => void } | undefined
  constructor(private readonly desktop: DesktopFileDrag | undefined, private readonly reportFailure: () => void) { }

  /** @param transfer - browser drop payload. @returns original bytes only for the active instance token. */
  read(transfer: DataTransfer): File | undefined { return this.active?.token === transfer.getData(FILE_DRAG_TOKEN_TYPE) ? this.active.file : undefined }

  /** @param source - owner-authorized original reader. @param caller - source lifetime. @returns synchronous drag startup with release. */
  async prepare(source: FileDragSource, caller: AbortSignal): Promise<PreparedFileDrag> {
    const signal = AbortSignal.any([caller, this.lifetime.signal])
    signal.throwIfAborted()
    const blob = await source.read(signal)
    signal.throwIfAborted()
    const mediaType = blob.type || source.mediaType
    const name = resolveDragFileName({ name: source.name, mediaType })
    if (this.desktop === undefined) return this.browser(new File([blob], name, { type: mediaType }), signal)
    const desktop = this.desktop
    const bytes = await bytesOf(blob)
    signal.throwIfAborted()
    const requestId = randomUUID() as FileDragRequestId
    const cancel = (): void => { desktop.cancel(requestId) }
    signal.addEventListener('abort', cancel, { once: true })
    let handle: FileDragHandle | undefined
    try {
      handle = await desktop.prepare({ kind: 'bytes', bytes, name, mediaType }, requestId)
      signal.throwIfAborted()
      return this.native(desktop, handle, signal)
    } catch (error) { if (handle !== undefined) desktop.release(handle); throw error }
    finally { signal.removeEventListener('abort', cancel) }
  }
  private native(desktop: DesktopFileDrag, handle: FileDragHandle, signal: AbortSignal): PreparedFileDrag {
    let starting: Promise<void> | undefined
    let started = false
    const release = (): void => {
      if (!this.prepared.delete(release)) return
      signal.removeEventListener('abort', release)
      if (starting === undefined) desktop.release(handle)
      else void starting.then(() => { desktop.release(handle) })
    }
    this.prepared.add(release); signal.addEventListener('abort', release, { once: true })
    return {
      start: () => {
        if (started || signal.aborted || !this.prepared.has(release)) return false
        started = true
        starting = desktop.start(handle).then(ok => { if (!ok && !signal.aborted) this.reportFailure() }, () => { if (!signal.aborted) this.reportFailure() })
        return false
      }, release
    }
  }
  private browser(file: File, signal: AbortSignal): PreparedFileDrag {
    const url = URL.createObjectURL(file)
    let started = false, released = false
    const retire = (): void => { this.prepared.delete(release); signal.removeEventListener('abort', release); URL.revokeObjectURL(url) }
    const release = (): void => { if (released) return; released = true; if (!started) retire() }
    this.prepared.add(release); signal.addEventListener('abort', release, { once: true })
    return {
      start: (transfer, element) => {
        if (released || signal.aborted) return false
        this.active?.end(); started = true
        const token = randomUUID()
        let ended = false
        const end = (): void => {
          if (ended) return; ended = true; element.removeEventListener('dragend', end); window.removeEventListener('drop', drop)
          this.active = undefined; started = false; if (released) retire()
        }
        const drop = (): void => { queueMicrotask(end) }
        this.active = { token, file, end }; element.addEventListener('dragend', end, { once: true }); window.addEventListener('drop', drop, { once: true })
        transfer.effectAllowed = 'copy'; transfer.setData(FILE_DRAG_TOKEN_TYPE, token)
        transfer.setData('DownloadURL', `${file.type || 'application/octet-stream'}:${file.name}:${url}`)
        return true
      }, release
    }
  }
  /** Retire owned native preparations and active browser tokens. */
  dispose(): void { this.lifetime.abort(); this.active?.end(); for (const release of this.prepared) release() }
}
