/** File export naming, browser transfer token type, and native byte-copy requests. */
import mime from 'mime'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Browser transfer token type; original bytes stay with the application owner. */
export const FILE_DRAG_TOKEN_TYPE = 'application/x-dsh-file'

/** Opaque preparation identity, minted and resolved only by the desktop main process. */
export type FileDragHandle = Branded<'FileDragHandle'>

/** Caller-minted identity for cancelling a native preparation before it returns a handle. */
export type FileDragRequestId = Branded<'FileDragRequestId'>

/** Caller-supplied export naming, shared by Web and Desktop. */
export interface DragFileName {
  readonly name?: string | undefined
  readonly mediaType: string
  readonly outputExtension?: string | undefined
}

/** Native preparation copies authorized original bytes; raw filesystem paths are not accepted. */
export type DesktopFileSource = DragFileName & { readonly kind: 'bytes'; readonly bytes: Uint8Array }

/** Native file operations; no request accepts a raw renderer filesystem path. */
export interface DesktopFileDrag {
  /**
   * @param source - owner-authorized original bytes.
   * @param requestId - cancellation identity.
   * @returns a window-bound handle.
   */
  prepare(this: void, source: DesktopFileSource, requestId: FileDragRequestId): Promise<FileDragHandle>
  /** Cancel unfinished preparation and release its unused resources. @param requestId - preparation identity. */
  cancel(this: void, requestId: FileDragRequestId): void
  /** @param handle - prepared file. @returns whether the OS accepted the drag. */
  start(this: void, handle: FileDragHandle): Promise<boolean>
  /** Release unused preparation; OS-delivered temporary files receive a bounded read grace period. @param handle - prepared file. */
  release(this: void, handle: FileDragHandle): void
}

/**
 * Resolve one platform-safe export filename. Explicit suffix wins; compatible suffixes survive.
 * A known conflicting suffix is replaced from MIME; unknown MIME never rejects a supplied name.
 * @param request - caller name, declared content type, and optional explicit suffix.
 * @returns cleaned filename, with MIME-derived suffix only when needed.
 */
export function resolveDragFileName(request: DragFileName): string {
  const { name = 'file', mediaType, outputExtension } = request
  let clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_').replace(/^[. ]+|[. ]+$/gu, '') || 'file'
  const dot = clean.lastIndexOf('.')
  const suffix = dot < 0 ? '' : clean.slice(dot + 1)
  const declared = mediaType.replace(/;.*$/su, '').trim().toLowerCase()
  const preferred = declared === 'application/octet-stream' ? null : mime.getExtension(declared)
  const explicit = outputExtension?.replace(/^\./u, '').replace(/[^a-z\d_-]/giu, '')
  const compatible = suffix !== '' && mime.getType(`file.${suffix}`) === declared
  const extension = explicit || (suffix === '' || (preferred !== null && !compatible) ? preferred : suffix)
  if (extension) clean = `${dot < 0 ? clean : clean.slice(0, dot)}.${extension}`
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(clean)) clean = `_${clean}`
  const finalDot = clean.lastIndexOf('.')
  const tail = finalDot < 0 ? '' : clean.slice(finalDot)
  const encoder = new TextEncoder()
  const truncate = (value: string, bytes: number): string => {
    let result = ''
    for (const character of value) {
      const length = encoder.encode(character).length
      if (length > bytes) break
      result += character
      bytes -= length
    }
    return result
  }
  const extensionTail = truncate(tail, 32)
  return `${truncate(finalDot < 0 ? clean : clean.slice(0, finalDot), 255 - encoder.encode(extensionTail).length)}${extensionTail}`
}
