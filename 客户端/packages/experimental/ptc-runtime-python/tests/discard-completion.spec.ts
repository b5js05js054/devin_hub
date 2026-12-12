/** Completion selection crosses the real Python host request codec before program execution. */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createRuntimeContext } from './setup.ts'
import PythonPtcRuntime from '../src/index.ts'

const { probe, spawn } = vi.hoisted(() => ({ probe: vi.fn(() => 'cpython 3 11 0'), spawn: vi.fn() }))
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, execFileSync: probe, spawn }
})

it.each([true, false, undefined])('forwards completion discard=%s without changing the default canonical-return choice', async discardCompletion => {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  const proto = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, stdio: [stdin, stdout, stderr, proto] })
  const booted = Promise.withResolvers<Record<string, unknown>>()
  proto.write = chunk => {
    const frame = JSON.parse(String(chunk)) as Record<string, unknown>
    if (frame.type === 'boot') booted.resolve(frame)
    return true
  }
  spawn.mockReturnValue(child)
  // Only the host codec runs here; the POSIX child process and its platform are controlled fixtures.
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  onTestFinished(() => { Object.defineProperty(process, 'platform', { value: platform, configurable: true }) })
  const ctx = await createRuntimeContext()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    for (const stream of [stdin, stdout, stderr, proto]) stream.destroy()
    spawn.mockReset()
  })
  await ctx.plugin(PythonPtcRuntime, { pythonBin: process.execPath })
  const running = ctx.ptcRuntime.run(ctx.ptcRuntime.resolve({ program: 'return 3', bindings: [],
    ...discardCompletion === undefined ? {} : { discardCompletion },
  }))
  running.catch(booted.reject)
  const boot = await booted.promise
  proto.emit('data', Buffer.from('{"type":"boot-ack"}\n'))
  proto.emit('data', Buffer.from('{"type":"log","text":"visible"}\n{"type":"done"}\n'))
  await running
  expect(boot.discardCompletion === true).toBe(discardCompletion === true)
})
