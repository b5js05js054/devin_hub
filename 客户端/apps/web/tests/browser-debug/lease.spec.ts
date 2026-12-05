/** Sender and guest lifetime checks precede every debugger operation on the desktop. */
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
type Owner = Parameters<InstanceType<typeof DesktopBrowserGuests>['acquire']>[0]

const electronModule = createRequire(new URL('../../../desktop/package.json', import.meta.url)).resolve('electron')
vi.doMock(electronModule, () => ({ app: { isPackaged: false }, ipcMain: { handle: vi.fn() }, session: { fromPartition: () => ({
  setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
  on() {}, webRequest: { onBeforeRequest() {} },
}) } }))
const { DesktopBrowserGuests } = await import('../../../desktop/src/browser-guests.ts')

it('refuses a foreign or unbound lease before acquiring a debugger', async () => {
  const guests = new DesktopBrowserGuests(() => 'http://127.0.0.1:8080')
  const owner = new EventEmitter() as Owner
  const foreign = new EventEmitter() as Owner
  const { lease } = guests.acquire(owner, 'local-workspace')
  const input = { action: 'attach', expectedUrl: 'http://127.0.0.1:4200', ownProject: true }
  expect(guests).toHaveProperty('debug')
  expect(await guests.debug(foreign, lease, input)).toEqual({ ok: false, reason: 'expired' })
  expect(await guests.debug(owner, lease, input)).toEqual({ ok: false, reason: 'expired' })
  await guests.release(owner, lease)
  expect(await guests.debug(owner, lease, input)).toEqual({ ok: false, reason: 'expired' })
})
