import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'

class DesktopIpc extends EventEmitter {
  connected = true
  readonly messages: object[] = []
  send(message: object, callback: (error: Error | null) => void): void {
    this.messages.push(message)
    callback(null)
  }
}

const scopes: Context[] = []
afterEach(async () => {
  await Promise.all(scopes.splice(0).map(ctx => ctx.fiber.dispose()))
  vi.useRealTimers()
})

async function installed(ipc = new DesktopIpc(), receiverPath?: string) {
  const { installDesktopTextureTransport } = await import('../src/texture-transport.ts')
  const ctx = new Context()
  scopes.push(ctx)
  installDesktopTextureTransport(ctx, receiverPath, ipc)
  return { ctx, ipc, transport: ctx.get('desktopTextureTransport')! }
}

it('parses a trailing receiver option without shifting the existing Host positional arguments', async () => {
  const { parseDesktopHostArguments } = await import('../src/texture-transport.ts')
  const receiver = join(process.cwd(), 'lib', 'native', 'frame_receiver.node')
  const positionals = ['runtime', 'profile', 'primary', 'pnpm.mjs', 'bin']
  expect(parseDesktopHostArguments([...positionals, '--frame-receiver-path', receiver])).toEqual({ positionals, frameReceiverPath: receiver })
  expect(parseDesktopHostArguments(positionals)).toEqual({ positionals })
  expect(() => parseDesktopHostArguments([...positionals, '--frame-receiver-path', 'relative.node'])).toThrow('must be absolute')
})

it('provides only an optional receiver path and correlated transport instead of an experimental service', async () => {
  const receiver = join(process.cwd(), 'native', 'frame_receiver.node')
  const { ctx, ipc, transport } = await installed(undefined, receiver)
  expect(ctx.get('desktopFrameReceiver')).toEqual({ path: receiver })
  expect(ctx.get('sharedTexture')).toBeUndefined()
  const capabilities = transport.request({ op: 'capabilities' }, 500)
  const adapter = transport.request({ op: 'adapter-luid', timeoutMs: 500 }, 500)
  expect(ipc.messages).toEqual([
    { type: 'shared-texture', requestId: 1, request: { op: 'capabilities' } },
    { type: 'shared-texture', requestId: 2, request: { op: 'adapter-luid', timeoutMs: 500 } },
  ])
  ipc.emit('message', { type: 'shared-texture', requestId: 2, value: '0:abcd' })
  ipc.emit('message', { type: 'shared-texture', requestId: 1, value: { supported: false, reason: 'native-payload-unavailable', pid: 123 } })
  await expect(adapter).resolves.toBe('0:abcd')
  await expect(capabilities).resolves.toEqual({ supported: false, reason: 'native-payload-unavailable', pid: 123 })
})

it('rejects pending transactions and notifies live subscribers once when the private process disconnects', async () => {
  const { ipc, transport } = await installed()
  const disconnected = vi.fn()
  const removed = vi.fn()
  transport.onDisconnect(disconnected)
  transport.onDisconnect(removed)()
  const operation = transport.request({ op: 'capabilities' }, 500)
  const rejected = expect(operation).rejects.toThrow('disconnected')
  ipc.emit('disconnect')
  ipc.emit('disconnect')
  await rejected
  expect(disconnected).toHaveBeenCalledOnce()
  expect(removed).not.toHaveBeenCalled()
  await expect(transport.request({ op: 'capabilities' }, 500)).rejects.toThrow('disconnected')
})

it.each([
  { type: 'shared-texture', requestId: 1, value: null, error: 'both' },
  { type: 'shared-texture', requestId: 1 },
  { type: 'shared-texture', requestId: -1, value: null },
])('fails closed for malformed Main settlement %j', async (message) => {
  const { ipc, transport } = await installed()
  const operation = transport.request({ op: 'capabilities' }, 500)
  const rejected = expect(operation).rejects.toThrow('Invalid Desktop shared-texture reply')
  ipc.emit('message', message)
  await rejected
  await expect(transport.request({ op: 'capabilities' }, 500)).rejects.toThrow('disconnected')
})

it('times out one request without closing unrelated transactions or accepting a late reply', async () => {
  vi.useFakeTimers()
  const { ipc, transport } = await installed()
  const first = transport.request({ op: 'capabilities' }, 10)
  const second = transport.request({ op: 'capabilities' }, 100)
  const rejected = expect(first).rejects.toThrow('timed out')
  await vi.advanceTimersByTimeAsync(10)
  await rejected
  ipc.emit('message', { type: 'shared-texture', requestId: 1, value: 'late' })
  ipc.emit('message', { type: 'shared-texture', requestId: 2, value: 'current' })
  await expect(second).resolves.toBe('current')
})

it('removes process listeners and pending work with its owning Cordis scope', async () => {
  const { ctx, ipc, transport } = await installed()
  const closed = vi.fn()
  transport.onDisconnect(closed)
  const operation = transport.request({ op: 'capabilities' }, 500)
  const rejected = expect(operation).rejects.toThrow('disconnected')
  await ctx.fiber.dispose()
  await rejected
  expect(ipc.listenerCount('message')).toBe(0)
  expect(ipc.listenerCount('disconnect')).toBe(0)
  expect(closed).toHaveBeenCalledOnce()
})
