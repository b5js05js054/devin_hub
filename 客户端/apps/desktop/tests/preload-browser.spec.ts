import { EventEmitter } from 'node:events'
import type { AgentBrowserStatus } from '@deepseek-ai/dsh-browser-use'
import type { DesktopBrowserLeaseId, DesktopBrowserRequestId } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, expect, it, vi } from 'vitest'
import { createDesktopBrowserBridge } from '../src/preload-browser.ts'
import { DESKTOP_IPC } from '../src/ipc.ts'

const electron = vi.hoisted(() => ({ ipcRenderer: { on: vi.fn(), invoke: vi.fn() } }))
vi.mock('electron', () => electron)
afterEach(() => { vi.resetAllMocks() })

function fixture() {
  const events = new EventEmitter()
  electron.ipcRenderer.on.mockImplementation((name, listener) => events.on(name, listener))
  const bridge = createDesktopBrowserBridge()
  const lease = 'fixture-lease' as DesktopBrowserLeaseId
  const status: AgentBrowserStatus = { lease, sessionId: SessionId('fixture-session'), state: 'active' }
  return { bridge, events, lease, status }
}

it('delivers complete grant status without sending status to link subscribers', () => {
  const f = fixture(); const statuses = vi.fn(); const links = vi.fn()
  const offStatus = f.bridge.onAgentStatus!(f.lease, statuses)
  const offLink = f.bridge.onOpenRequested(f.lease, links)
  f.events.emit(DESKTOP_IPC.browserAgentStatus, {}, f.status)
  expect(statuses).toHaveBeenCalledExactlyOnceWith(f.status)
  expect(links).not.toHaveBeenCalled()
  f.events.emit(DESKTOP_IPC.browserOpenRequested, {}, { lease: f.lease, url: 'https://example.test/' })
  expect(links).toHaveBeenCalledExactlyOnceWith('https://example.test/')
  expect(statuses).toHaveBeenCalledOnce()
  offStatus(); offLink()
  f.events.emit(DESKTOP_IPC.browserAgentStatus, {}, { ...f.status, state: 'stopped' })
  expect(statuses).toHaveBeenCalledOnce()
})

it('ignores incomplete status and contains a failing subscriber', () => {
  const f = fixture(); const statuses = vi.fn()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  f.bridge.onAgentStatus!(f.lease, () => { throw new Error('consumer failed') })
  f.bridge.onAgentStatus!(f.lease, statuses)
  f.events.emit(DESKTOP_IPC.browserAgentStatus, {}, { lease: f.lease, state: 'active' })
  expect(statuses).not.toHaveBeenCalled()
  expect(() => f.events.emit(DESKTOP_IPC.browserAgentStatus, {}, f.status)).not.toThrow()
  expect(statuses).toHaveBeenCalledExactlyOnceWith(f.status)
  expect(report).toHaveBeenCalledOnce()
  report.mockRestore()
})

it('queries the existing grant rather than assuming an unbound guest', async () => {
  const f = fixture()
  electron.ipcRenderer.invoke.mockResolvedValueOnce(f.status)
  await expect(f.bridge.agentStatus!(f.lease)).resolves.toEqual(f.status)
  expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(DESKTOP_IPC.browserAgentStatus, f.lease)
})

it('uses only serializable request identity and awaits cancellation acknowledgement', async () => {
  const f = fixture(); const id = 'c7aa1fb3-6082-4fc0-b21a-5de7ac820a20' as DesktopBrowserRequestId
  const commands = [['get', 'title']]
  const cancelled = Promise.withResolvers<void>()
  electron.ipcRenderer.invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
    if (channel === DESKTOP_IPC.browserAgentRun) {
      expect(args).toEqual([f.status.sessionId, id, commands])
      return { kind: 'unbound' }
    }
    if (channel === DESKTOP_IPC.browserAgentCancel) { expect(args).toEqual([id]); return cancelled.promise }
    throw new Error('unexpected channel')
  })
  await expect(f.bridge.runAgent!(f.status.sessionId, id, commands)).resolves.toEqual({ kind: 'unbound' })
  let settled = false
  const cancel = f.bridge.cancelAgent!(id).then(() => { settled = true })
  await Promise.resolve(); expect(settled).toBe(false)
  cancelled.resolve(); await cancel
  expect(settled).toBe(true)
})
