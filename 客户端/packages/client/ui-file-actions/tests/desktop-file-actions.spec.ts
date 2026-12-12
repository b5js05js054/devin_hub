import { afterEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { FileSaveResult } from '../src/types.ts'
type Handler = (event: IpcMainInvokeEvent, value: unknown) => Promise<FileSaveResult | void>

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'

const native = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), download: '', afterClose: undefined as (() => void) | undefined, showSaveDialog: vi.fn(), showItemInFolder: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => native.download }, ipcMain: { handle: (key: string, fn: Handler) => native.handlers.set(key, fn), removeHandler: (key: string) => native.handlers.delete(key) }, dialog: { showSaveDialog: native.showSaveDialog }, shell: { showItemInFolder: native.showItemInFolder } }))
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs, open: async (...args: Parameters<typeof fs.open>) => {
      const file = await fs.open(...args)
      return { writeFile: file.writeFile.bind(file), close: async () => { await file.close(); native.afterClose?.() } }
    }
  }
})
import { installFileActions } from '../../../../apps/desktop/src/file-actions.ts'
let stop: (() => Promise<void>) | undefined
let root: string | undefined
afterEach(async () => { await stop?.(); if (root !== undefined) await rm(root, { recursive: true, force: true }); native.handlers.clear(); native.afterClose = undefined; vi.clearAllMocks() })
it('writes exact authorized bytes and reveals only files saved by the owning window', async () => {
  root = await mkdtemp(join(tmpdir(), 'file-actions-')); native.download = root
  const window = Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), { mainFrame: {} }), isDestroyed: () => false })
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame } as IpcMainInvokeEvent
  stop = installFileActions(value => { if (value !== event) throw new Error('denied'); return window as never })
  const save = native.handlers.get('dsh-desktop:file-save')!
  const reveal = native.handlers.get('dsh-desktop:file-reveal')!
  const result = await save(event, { bytes: new Uint8Array([0, 255, 128, 9]), name: '../secret.bin', mediaType: 'application/octet-stream', mode: 'download' })
  if (result?.status !== 'saved') throw new Error('Native save did not complete')
  expect(result.status).toBe('saved')
  expect(result.path).toBe(join(root, '_secret.bin'))
  expect([...await readFile(result.path)]).toEqual([0, 255, 128, 9])
  await reveal(event, result.path)
  expect(native.showItemInFolder).toHaveBeenCalledWith(result.path)
  await expect(reveal(event, join(root, 'not-saved'))).rejects.toThrow()
  await expect(save({} as IpcMainInvokeEvent, { bytes: new Uint8Array(), mode: 'download', mediaType: '' })).rejects.toThrow('denied')
  await expect(save(event, { path: 'C:/private', mode: 'download', mediaType: '' })).rejects.toThrow()
})

it('rejects an obsolete window result without deleting bytes whose download write completed', async () => {
  root = await mkdtemp(join(tmpdir(), 'file-actions-commit-')); native.download = root
  const window = Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), { mainFrame: {} }), isDestroyed: () => false })
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame } as IpcMainInvokeEvent
  stop = installFileActions(() => window as never)
  native.afterClose = () => { window.webContents.emit('did-start-navigation', {}, 'https://other.invalid', false, true) }
  const save = native.handlers.get('dsh-desktop:file-save')!
  await expect(save(event, { bytes: new Uint8Array([0, 255]), name: 'completed.bin', mediaType: 'application/octet-stream', mode: 'download' })).rejects.toThrow()
  expect([...await readFile(join(root, 'completed.bin'))]).toEqual([0, 255])
})
