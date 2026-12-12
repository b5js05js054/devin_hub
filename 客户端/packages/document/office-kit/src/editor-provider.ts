/** Native read-only documents opened lazily from this provider's Kit installation, independently of conversion admission. */
import { createRequire } from 'node:module'
import type { ConverterOptions } from '@deepseek-ai/libreoffice-kit'
import type { EditorDocument, OpenDocumentOptions } from '@deepseek-ai/libreoffice-kit/editor'
import { OfficeKitError } from './errors.ts'

/** Authorized in-memory Office source; editing is rejected and engine resolution stays provider-owned. */
export interface OfficeEditorRequest extends Omit<OpenDocumentOptions, 'options'> {
  /** Overrides for this document only; omitted fields retain provider font, archive, and operation settings. */
  readonly options?: Omit<ConverterOptions, 'resolveEnginePackage'>
}

/** Owns pending opens and document cleanup until callers close them or the provider is disposed. */
export class EditorProvider {
  private readonly lifetime = new AbortController()
  private readonly pending = new Set<Promise<EditorDocument>>()
  private readonly documents = new Set<EditorDocument>()
  private editor: Promise<typeof import('@deepseek-ai/libreoffice-kit/editor')> | undefined
  private disposal: Promise<void> | undefined

  /** @param options - Provider limits applied before per-document overrides. @param warn - Reports asynchronous cleanup failure. */
  constructor(private readonly options: ConverterOptions, private readonly warn: (error: unknown) => void) {}

  /** @param request - Caller-authorized document bytes and lifetime. @returns A read-only document owned until close. */
  open(request: OfficeEditorRequest): Promise<EditorDocument> {
    const opening = this.openDocument(request)
    this.pending.add(opening)
    void opening.then(() => { this.pending.delete(opening) }, () => { this.pending.delete(opening) })
    return opening
  }

  private async load(): Promise<typeof import('@deepseek-ai/libreoffice-kit/editor')> {
    if (this.editor === undefined) {
      const loading = import('@deepseek-ai/libreoffice-kit/editor').catch((cause: unknown) => {
        this.editor = undefined
        throw new OfficeKitError('unavailable', 'LibreOffice Kit editor is unavailable; install a compatible Kit and native engine.', { cause })
      })
      this.editor = loading
    }
    return this.editor
  }

  private async openDocument(request: OfficeEditorRequest): Promise<EditorDocument> {
    const signal = request.signal === undefined ? this.lifetime.signal : AbortSignal.any([request.signal, this.lifetime.signal])
    signal.throwIfAborted()
    if (request.writable === true) throw new OfficeKitError('invalid-request', 'Native Office preview is read-only.')
    const editor = await this.load()
    signal.throwIfAborted()
    const fromKit = createRequire(import.meta.resolve('@deepseek-ai/libreoffice-kit'))
    const resolveEnginePackage = (name: string): string => {
      const path = fromKit.resolve(`${name}/package.json`)
      return name === '@deepseek-ai/libreoffice-kit-wasm' ? path : path.replace(/\.asar(?=[\\/]|$)/u, '.asar.unpacked')
    }
    const document = await editor.openDocument({ ...request, writable: false, signal,
      options: { ...this.options, ...request.options, resolveEnginePackage } })
    if (signal.aborted) {
      try { await document.close() } catch (error) { this.warn(error) }
      signal.throwIfAborted()
    }
    const nativeClose = document.close.bind(document)
    let closing: Promise<void> | undefined
    const close = (): Promise<void> => {
      if (closing !== undefined) return closing
      signal.removeEventListener('abort', aborted)
      closing = nativeClose().then(() => { this.documents.delete(document) })
      return closing
    }
    const aborted = (): void => { void close().catch(this.warn) }
    document.close = close
    this.documents.add(document)
    signal.addEventListener('abort', aborted, { once: true })
    return document
  }

  /** Abort pending and active documents and await native process and scratch cleanup. @returns Idempotent disposal completion. */
  dispose(): Promise<void> {
    return this.disposal ??= this.closeAll()
  }

  private async closeAll(): Promise<void> {
    this.lifetime.abort(new OfficeKitError('unavailable', 'Office kit has been disposed.'))
    await Promise.allSettled(this.pending)
    const settled = await Promise.allSettled([...this.documents].map(document => document.close()))
    const failures = settled.filter(result => result.status === 'rejected')
    if (failures.length > 0) throw new AggregateError(failures.map((result): unknown => result.reason), 'Native Office document cleanup failed.')
  }
}
