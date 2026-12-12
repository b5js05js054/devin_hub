/** Trusted product windows may save authorized bytes, never read arbitrary renderer paths. */
import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { open, rename, rm, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolveDragFileName } from '@deepseek-ai/dsh-util-file-drag'
import type { FileSaveResult } from '@deepseek-ai/dsh-client-ui-file-actions/types'

const SAVE = 'dsh-desktop:file-save'
const REVEAL = 'dsh-desktop:file-reveal'

function requestOf(value: unknown, maxBytes: number): { bytes: Uint8Array; name?: string; mediaType: string; mode: 'download' | 'saveAs' } {
  if (typeof value !== 'object' || value === null || !('bytes' in value) || !(value.bytes instanceof Uint8Array)
    || value.bytes.byteLength > maxBytes || !('mediaType' in value) || typeof value.mediaType !== 'string'
    || !('mode' in value) || (value.mode !== 'download' && value.mode !== 'saveAs')
    || ('name' in value && typeof value.name !== 'string') || 'path' in value || 'url' in value) throw new Error('Invalid file save request')
  return { bytes: new Uint8Array(value.bytes), mediaType: value.mediaType, mode: value.mode, ...'name' in value ? { name: value.name as string } : {} }
}

/**
 * Install byte-only saves and saved-destination reveal. Every operation rechecks the owning product frame.
 * @param owner - rejects shell pages, subframes, and unowned windows.
 * @returns shutdown awaiting writes and removing IPC handlers, without removing completed files.
 */
export function installFileActions(owner: (event: IpcMainInvokeEvent) => BrowserWindow): () => Promise<void> {
  const maxBytes = Number(process.env.DSH_DESKTOP_FILE_MAX_BYTES ?? 64 * 1024 * 1024)
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('DSH_DESKTOP_FILE_MAX_BYTES must be a positive integer')
  let disposed = false
  const pending = new Set<Promise<FileSaveResult>>()
  const windows = new Map<BrowserWindow, { paths: Set<string>; lifetime: AbortController; detach: () => void }>()
  const authorize = (event: IpcMainInvokeEvent): BrowserWindow => { if (disposed) throw new Error('File actions closed'); return owner(event) }
  const windowState = (window: BrowserWindow) => {
    const existing = windows.get(window)
    if (existing !== undefined) return existing
    const lifetime = new AbortController()
    const invalidate = (): void => { lifetime.abort(); state.paths.clear(); state.detach(); windows.delete(window) }
    const navigate = (_event: Electron.Event, _url: string, inPlace: boolean, mainFrame: boolean): void => { if (mainFrame && !inPlace) invalidate() }
    const state = { paths: new Set<string>(), lifetime, detach: () => { window.removeListener('closed', invalidate); window.webContents.removeListener('did-start-navigation', navigate) } }
    window.once('closed', invalidate); window.webContents.on('did-start-navigation', navigate); windows.set(window, state)
    return state
  }
  const save = async (event: IpcMainInvokeEvent, value: unknown): Promise<FileSaveResult> => {
    const window = authorize(event)
    const request = requestOf(value, maxBytes)
    const state = windowState(window)
    const check = (): void => { state.lifetime.signal.throwIfAborted(); if (authorize(event) !== window) throw new Error('File window changed') }
    const name = resolveDragFileName(request)
    let destination = join(app.getPath('downloads'), name)
    let temporary: string | undefined
    let reserved: string | undefined
    try {
      if (request.mode === 'saveAs') {
        const result = await dialog.showSaveDialog(window, { defaultPath: destination, properties: ['showOverwriteConfirmation', 'createDirectory'] })
        check()
        if (result.canceled || result.filePath === undefined) return { status: 'cancelled' }
        destination = result.filePath
        if (!isAbsolute(destination) || destination.includes('\0')) throw new Error('Invalid save destination')
        temporary = join(dirname(destination), `.dsh-save-${randomUUID()}.tmp`)
        const file = await open(temporary, 'wx', 0o600)
        try { await file.writeFile(request.bytes) } finally { await file.close() }
        check()
        await rename(temporary, destination)
        temporary = undefined
      } else {
        if (!isAbsolute(destination)) throw new Error('Invalid downloads directory')
        const extension = extname(name); const stem = name.slice(0, name.length - extension.length)
        for (let index = 0;;index++) {
          check()
          destination = join(app.getPath('downloads'), index === 0 ? name : `${stem} (${index})${extension}`)
          let file
          try { file = await open(destination, 'wx', 0o600) } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') continue
            throw error
          }
          reserved = destination
          try { await file.writeFile(request.bytes) } finally { await file.close() }
          reserved = undefined
          check()
          break
        }
      }
      check()
      state.paths.add(destination)
      return { status: 'saved', path: destination }
    } finally {
      if (temporary !== undefined) await rm(temporary, { force: true })
      if (reserved !== undefined) await rm(reserved, { force: true })
    }
  }
  ipcMain.handle(SAVE, (event, value: unknown) => {
    const operation = save(event, value); pending.add(operation)
    void operation.then(() => { pending.delete(operation) }, () => { pending.delete(operation) })
    return operation
  })
  ipcMain.handle(REVEAL, async (event, value: unknown) => {
    const window = authorize(event)
    const state = windows.get(window)
    if (typeof value !== 'string' || !isAbsolute(value) || state === undefined || !state.paths.has(value)) throw new Error('File destination is not owned by this window')
    const info = await stat(value)
    state.lifetime.signal.throwIfAborted(); authorize(event)
    if (!info.isFile()) throw new Error('Saved destination unavailable')
    shell.showItemInFolder(value)
  })
  return async () => {
    disposed = true; ipcMain.removeHandler(SAVE); ipcMain.removeHandler(REVEAL)
    for (const state of windows.values()) { state.lifetime.abort(); state.paths.clear(); state.detach() }
    windows.clear(); await Promise.allSettled(pending)
  }
}
