import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'

function childProcess() {
  return Object.assign(new EventEmitter(), {
    pid: 12345, connected: true,
    send: vi.fn((_message: object, callback: (error: Error | null) => void) => { callback(null); return true }),
    kill: vi.fn(),
  })
}

it('reports native payload absence with the real Main pid and no fabricated native endpoint', async () => {
  const { createDesktopSharedTextures } = await import('../src/shared-texture.ts')
  const textures = createDesktopSharedTextures('unused-app-path', () => undefined)
  const child = childProcess()
  const fail = vi.fn()
  const receive = textures.channel.attach(child, { stopping: () => false, fail })
  expect(receive({ type: 'shared-texture', requestId: 1, request: { op: 'capabilities' } })).toBe(true)
  await vi.waitFor(() => { expect(child.send).toHaveBeenCalled() })
  expect(child.send.mock.calls[0]![0]).toEqual({
    type: 'shared-texture', requestId: 1,
    value: { supported: false, reason: 'native-payload-unavailable', pid: process.pid },
  })
  expect(fail).not.toHaveBeenCalled()
  await textures.dispose()
})

it('refuses unsupported adapter queries and invalid control requests without touching a native device', async () => {
  const { createDesktopSharedTextures } = await import('../src/shared-texture.ts')
  const textures = createDesktopSharedTextures('unused-app-path', () => undefined)
  const child = childProcess()
  const receive = textures.channel.attach(child, { stopping: () => false, fail: vi.fn() })
  expect(receive({ type: 'update-tasks', requestId: 9 })).toBe(false)
  receive({ type: 'shared-texture', requestId: 1, request: { op: 'adapter-luid', timeoutMs: 100 } })
  receive({ type: 'shared-texture', requestId: 2, request: { op: 'frames', handle: 'page-native-handle' } })
  await vi.waitFor(() => { expect(child.send).toHaveBeenCalledTimes(2) })
  for (const [reply] of child.send.mock.calls) {
    expect(reply).toHaveProperty('error', expect.any(String))
    expect(reply).not.toHaveProperty('value')
  }
  await textures.dispose()
})

it('fails a malformed Host envelope before any capability operation and rejects controls during stop', async () => {
  const { createDesktopSharedTextures } = await import('../src/shared-texture.ts')
  const textures = createDesktopSharedTextures('unused-app-path', () => undefined)
  const child = childProcess()
  const fail = vi.fn()
  let stopping = false
  const receive = textures.channel.attach(child, { stopping: () => stopping, fail })
  receive({ type: 'shared-texture', requestId: 0, request: { op: 'capabilities' } })
  expect(fail).toHaveBeenCalledOnce()
  expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  stopping = true
  receive({ type: 'shared-texture', requestId: 2, request: { op: 'capabilities' } })
  await vi.waitFor(() => { expect(child.send).toHaveBeenCalled() })
  expect(child.send.mock.calls[0]![0]).toEqual({ type: 'shared-texture', requestId: 2, error: 'Desktop shared textures are unavailable' })
  await textures.dispose()
})
