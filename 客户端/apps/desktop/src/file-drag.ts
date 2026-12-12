/** Native drags use private byte copies and window-bound, single-use handles. */
import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type NativeImage } from 'electron'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { lstatSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolveDragFileName, type DesktopFileSource, type FileDragHandle } from '@deepseek-ai/dsh-util-file-drag'

const PREPARE = 'dsh-desktop:file-drag-prepare', CANCEL = 'dsh-desktop:file-drag-cancel', START = 'dsh-desktop:file-drag-start', RELEASE = 'dsh-desktop:file-drag-release'
function requestOf(value: unknown, maxBytes: number): DesktopFileSource {
  if (typeof value !== 'object' || value === null || !('kind' in value) || value.kind !== 'bytes' || !('bytes' in value) || !(value.bytes instanceof Uint8Array)
    || value.bytes.byteLength > maxBytes || !('mediaType' in value) || typeof value.mediaType !== 'string' || ('name' in value && value.name !== undefined && typeof value.name !== 'string')
    || ('outputExtension' in value && value.outputExtension !== undefined && typeof value.outputExtension !== 'string') || 'path' in value || 'address' in value) throw new Error('Invalid file drag request')
  return {
    kind: 'bytes', bytes: new Uint8Array(value.bytes), mediaType: value.mediaType, ...'name' in value && typeof value.name === 'string' ? { name: value.name } : {},
    ...'outputExtension' in value && typeof value.outputExtension === 'string' ? { outputExtension: value.outputExtension } : {}
  }
}
function positive(name: string, fallback: number): number { const value = Number(process.env[name] ?? fallback); if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`); return value }
async function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const cancelled = Promise.withResolvers<never>()
  const abort = (): void => { cancelled.reject(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([operation, cancelled.promise]) } finally { signal.removeEventListener('abort', abort) }
}

/**
 * Install byte-only native drag IPC; no renderer request can read or borrow a source path.
 * @param owner - verifies the product window, main frame, and application URL.
 * @returns shutdown aborting preparation, awaiting writes, and deleting private copies.
 */
export function installDesktopFileDrag(owner: (event: IpcMainInvokeEvent) => BrowserWindow): () => Promise<void> {
  const maxBytes = positive('DSH_DESKTOP_FILE_MAX_BYTES', 64 * 1024 * 1024)
  const graceMs = positive('DSH_DESKTOP_FILE_DRAG_GRACE_MS', 300_000)
  const maxPrepared = positive('DSH_DESKTOP_FILE_DRAG_MAX_PREPARED', 32)
  let disposed = false
  const pending = new Set<Promise<FileDragHandle>>()
  const preparations = new Map<string, { window: BrowserWindow; abort: AbortController }>()
  const handles = new Map<FileDragHandle, { window: BrowserWindow; file: string; directory: string; size: number; icon: NativeImage }>()
  const directories = new Set<string>()
  const removals = new Set<Promise<void>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const lifetime = new AbortController()
  const windows = new Map<BrowserWindow, { abort: AbortController; detach: () => void }>()
  const authorize = (event: IpcMainInvokeEvent): BrowserWindow => { if (disposed) throw new Error('File drag closed'); return owner(event) }
  const remove = (directory: string): Promise<void> => {
    const operation = rm(directory, { recursive: true, force: true }).then(() => { directories.delete(directory) })
    removals.add(operation); void operation.then(() => { removals.delete(operation) }, error => { removals.delete(operation); console.error('Unable to remove file drag copy', error) })
    return operation
  }
  const windowState = (window: BrowserWindow) => {
    const previous = windows.get(window); if (previous !== undefined) return previous
    const abort = new AbortController()
    const invalidate = (): void => {
      abort.abort(); state.detach(); windows.delete(window)
      for (const [handle, file] of handles) if (file.window === window) { handles.delete(handle); void remove(file.directory) }
    }
    const navigate = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean): void => { if (mainFrame && !inPlace) invalidate() }
    const state = { abort, detach: () => { window.removeListener('closed', invalidate); window.webContents.removeListener('did-start-navigation', navigate) } }
    window.once('closed', invalidate); window.webContents.on('did-start-navigation', navigate); windows.set(window, state); return state
  }
  const prepare = async (event: IpcMainInvokeEvent, value: unknown, requestId: unknown): Promise<FileDragHandle> => {
    const window = authorize(event)
    if (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > 128 || preparations.has(requestId)) throw new Error('Invalid file preparation identity')
    if (handles.size + preparations.size >= maxPrepared) throw new Error('Too many prepared files')
    const source = requestOf(value, maxBytes)
    const abort = new AbortController()
    const signal = AbortSignal.any([abort.signal, lifetime.signal, windowState(window).abort.signal])
    preparations.set(requestId, { window, abort })
    let directory: string | undefined
    const check = (): void => { signal.throwIfAborted(); if (authorize(event) !== window) throw new Error('File window changed') }
    try {
      check()
      const temp = app.getPath('temp')
      if (!isAbsolute(temp)) throw new Error('Invalid temporary directory')
      directory = await mkdtemp(join(temp, 'dsh-drag-')); directories.add(directory)
      const file = join(directory, resolveDragFileName(source))
      if (dirname(resolve(file)) !== resolve(directory)) throw new Error('Invalid export filename')
      check()
      await writeFile(file, source.bytes, { flag: 'wx', mode: 0o600, signal })
      const icon = await cancellable(app.getFileIcon(file, { size: 'normal' }), signal)
      check()
      const handle = randomUUID() as FileDragHandle
      handles.set(handle, { window, file, directory, size: source.bytes.byteLength, icon }); directory = undefined
      return handle
    } finally { preparations.delete(requestId); if (directory !== undefined) await remove(directory) }
  }
  ipcMain.handle(PREPARE, (event, value: unknown, requestId: unknown) => {
    const operation = prepare(event, value, requestId); pending.add(operation)
    void operation.then(() => { pending.delete(operation) }, () => { pending.delete(operation) })
    return operation
  })
  ipcMain.handle(CANCEL, (event, requestId: unknown) => {
    const window = authorize(event); if (typeof requestId !== 'string') return
    const entry = preparations.get(requestId); if (entry?.window === window) entry.abort.abort(new Error('File preparation cancelled'))
  })
  ipcMain.handle(START, (event, handle: unknown) => {
    const window = authorize(event)
    const entry = typeof handle === 'string' ? handles.get(handle as FileDragHandle) : undefined
    if (entry === undefined || entry.window !== window) return false
    handles.delete(handle as FileDragHandle)
    try {
      const info = lstatSync(entry.file)
      if (!info.isFile() || info.size !== entry.size || dirname(resolve(entry.file)) !== resolve(entry.directory)) throw new Error('File copy changed')
      authorize(event); window.webContents.startDrag({ file: entry.file, icon: entry.icon })
      const timer = setTimeout(() => { timers.delete(timer); void remove(entry.directory) }, graceMs)
      timer.unref(); timers.add(timer); return true
    } catch (_error) { void remove(entry.directory); return false }
  })
  ipcMain.handle(RELEASE, async (event, handle: unknown) => {
    const window = authorize(event)
    const entry = typeof handle === 'string' ? handles.get(handle as FileDragHandle) : undefined
    if (entry === undefined || entry.window !== window) return
    handles.delete(handle as FileDragHandle); await remove(entry.directory)
  })
  return async () => {
    disposed = true; lifetime.abort(); for (const channel of [PREPARE, CANCEL, START, RELEASE]) ipcMain.removeHandler(channel)
    for (const state of windows.values()) { state.abort.abort(); state.detach() } windows.clear()
    for (const timer of timers) clearTimeout(timer); timers.clear()
    await Promise.allSettled(pending); handles.clear(); await Promise.allSettled(removals)
    await Promise.all([...directories].map(remove))
  }
}
