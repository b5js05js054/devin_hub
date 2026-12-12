import { afterEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
type Handler = (event: IpcMainInvokeEvent, value: unknown, requestId?: unknown) => Promise<string | boolean | void> | boolean

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { EventEmitter } from 'node:events'
const native = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), temp: '', getFileIcon: vi.fn(async () => ({ icon: true })) }))
vi.mock('electron', () => ({ app: { getPath: () => native.temp, getFileIcon: native.getFileIcon }, ipcMain: { handle: (key: string, fn: Handler) => native.handlers.set(key, fn), removeHandler: (key: string) => native.handlers.delete(key) } }))
import { installDesktopFileDrag } from '../../../../apps/desktop/src/file-drag.ts'
let stop: (() => Promise<void>) | undefined
let root: string | undefined
afterEach(async () => { await stop?.(); if (root !== undefined) await rm(root, { recursive: true, force: true }); native.handlers.clear(); vi.clearAllMocks() })
function windowFixture() { return Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), { mainFrame: {}, startDrag: vi.fn<(request: { file: string }) => void>() }), isDestroyed: () => false }) }
it('drags only an owner-bound private copy with exact original bytes and consumes its handle once', async () => {
  root = await mkdtemp(join(tmpdir(), 'file-drag-')); native.temp = root
  const window = windowFixture(), other = windowFixture()
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame } as IpcMainInvokeEvent
  const otherEvent = { sender: other.webContents, senderFrame: other.webContents.mainFrame } as IpcMainInvokeEvent
  stop = installDesktopFileDrag(value => { if (value === event) return window as never; if (value === otherEvent) return other as never; throw new Error('denied') })
  const prepare = native.handlers.get('dsh-desktop:file-drag-prepare')!
  const start = native.handlers.get('dsh-desktop:file-drag-start')!
  const handle = await prepare(event, { kind: 'bytes', name: '../photo.png', mediaType: 'image/png', bytes: new Uint8Array([137, 80, 0, 255]) }, 'request')
  expect(await start(otherEvent, handle)).toBe(false)
  expect(await start(event, handle)).toBe(true)
  const file = window.webContents.startDrag.mock.calls[0]![0].file
  expect(dirname(file)).not.toBe(root)
  expect([...await readFile(file)]).toEqual([137, 80, 0, 255])
  expect(await start(event, handle)).toBe(false)
  await expect(prepare(event, { kind: 'resource', address: 'file:///private', mediaType: '' }, 'bad')).rejects.toThrow()
  await expect(prepare({} as IpcMainInvokeEvent, { kind: 'bytes', bytes: new Uint8Array(), mediaType: '' }, 'bad')).rejects.toThrow('denied')
  await stop(); stop = undefined
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
})
