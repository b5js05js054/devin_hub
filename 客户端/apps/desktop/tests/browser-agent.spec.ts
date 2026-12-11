import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, WebContents } from 'electron'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DesktopBrowserRequestId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DesktopBrowserGuests } from '../src/browser-guests.ts'

const ipc = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), isPackaged: true }, ipcMain: ipc,
  session: { fromPartition: () => ({
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(), on: vi.fn(), webRequest: { onBeforeRequest: vi.fn() },
  }) },
}))

// Only Electron is replaced: ownership, lifecycle and the CDP controller remain production code.
function fixture() {
  let destroyed = false
  let attached = false
  const debuggerEvents = new EventEmitter()
  const owner = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
  const guests = new DesktopBrowserGuests(() => undefined)
  guests.bind({ webContents: owner } as BrowserWindow & { webContents: typeof owner }, () => () => {})
  const reservation = guests.acquire(owner as WebContents & typeof owner, 'workspace')
  const page = Object.assign(new EventEmitter(), {
    getURL: () => 'about:blank#' + reservation.lease, getTitle: () => 'Fixture', isDestroyed: () => destroyed,
    close: () => { destroyed = true; page.emit('destroyed') }, setWindowOpenHandler: vi.fn(),
    debugger: {
      attach: () => { attached = true }, detach: () => { attached = false }, isAttached: () => attached,
      on: debuggerEvents.on.bind(debuggerEvents), off: debuggerEvents.off.bind(debuggerEvents),
      sendCommand: vi.fn(async (_method: string, _params?: Record<string, unknown>): Promise<unknown> => ({})),
    },
  })
  owner.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, { src: page.getURL(), partition: reservation.partition })
  owner.emit('did-attach-webview', {}, page)
  page.emit('dom-ready')
  const sessionId = SessionId('owned-session')
  const requestId = (): DesktopBrowserRequestId => randomUUID() as DesktopBrowserRequestId
  const run = (commands: readonly (readonly string[])[], id = requestId()) => guests.runAgent(owner as WebContents & typeof owner, sessionId, id, commands)
  onTestFinished(async () => {
    await guests.release(owner as WebContents & typeof owner, reservation.lease)
    const directory = join(tmpdir(), 'dsh-browser-agent-' + reservation.lease)
    await rm(directory, { recursive: true, force: true })
  })
  return { owner, guests, reservation, page, sessionId, run, requestId }
}

afterEach(() => { ipc.handle.mockClear() })

it('allows fallback only before first authorization, including after release', async () => {
  const f = fixture()
  expect(await f.run([['get', 'url']])).toEqual({ kind: 'unbound' })
  expect(await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, f.sessionId)).toEqual({ lease: f.reservation.lease, sessionId: f.sessionId, state: 'active' })
  await f.guests.stop(f.owner as WebContents & typeof f.owner, f.reservation.lease)
  expect(await f.run([['get', 'url']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }], skipped: 0 } })
  await f.guests.release(f.owner as WebContents & typeof f.owner, f.reservation.lease)
  expect(await f.run([['get', 'url']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
})

it('does not let another window execute a known Session grant', async () => {
  const f = fixture()
  await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, f.sessionId)
  const other = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
  expect(await f.guests.runAgent(other as WebContents & typeof other, f.sessionId, f.requestId(), [['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  expect(f.page.debugger.sendCommand).not.toHaveBeenCalled()
})

it('requires explicit reauthorization after native user input and retains the old Session tombstone on reassignment', async () => {
  const f = fixture()
  await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, f.sessionId)
  f.page.emit('before-input-event', {}, { type: 'keyDown', key: 'a' })
  expect(await f.run([['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  await f.guests.stop(f.owner as WebContents & typeof f.owner, f.reservation.lease)
  const otherId = SessionId('second-session')
  await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, otherId)
  expect(await f.run([['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  expect(await f.guests.runAgent(f.owner as WebContents & typeof f.owner, otherId, f.requestId(), [['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: true, result: { title: 'Fixture' } }] } })
})

it('stops every owned request before acknowledging user stop and discards stale success', async () => {
  const f = fixture()
  await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, f.sessionId)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<unknown>()
  f.page.debugger.sendCommand.mockImplementationOnce(async () => { entered.resolve(); return release.promise })
  const active = f.run([['get', 'title']])
  await entered.promise
  let stopped = false
  const stop = f.guests.stop(f.owner as WebContents & typeof f.owner, f.reservation.lease).then(value => { stopped = true; return value })
  expect(stopped).toBe(false)
  expect(await f.run([['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  release.resolve({})
  await expect(active).resolves.toMatchObject({ kind: 'handled', output: { results: [{ success: false }] } })
  await stop
  expect(stopped).toBe(true)
  expect(f.page.debugger.isAttached()).toBe(false)
})

it('request cancellation waits for the exact operation without revoking user consent', async () => {
  const f = fixture()
  await f.guests.authorize(f.owner as WebContents & typeof f.owner, f.reservation.lease, f.sessionId)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<unknown>()
  f.page.debugger.sendCommand.mockImplementationOnce(async () => { entered.resolve(); return release.promise })
  const id = f.requestId()
  const active = f.run([['get', 'title']], id)
  await entered.promise
  let cancelled = false
  const cancel = f.guests.cancelAgent(f.owner as WebContents & typeof f.owner, id).then(() => { cancelled = true })
  expect(cancelled).toBe(false)
  release.resolve({})
  await active
  await cancel
  expect(f.guests.agentStatus(f.owner as WebContents & typeof f.owner, f.reservation.lease)).toMatchObject({ state: 'active' })
  expect(await f.run([['get', 'title']])).toMatchObject({ kind: 'handled', output: { results: [{ success: true }] } })
})
