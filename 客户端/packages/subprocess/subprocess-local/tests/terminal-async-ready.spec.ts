import { Context } from '@deepseek-ai/cordis'
import type { IDisposable, IPty } from 'node-pty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SubprocessTerminalHandle } from '@deepseek-ai/dsh-subprocess'
import { WindowsProcessInspector } from '../src/windows-inspector.ts'
import type { WindowsProcessInspectorInternals } from '../src/windows-inspector.ts'

const shellPid = 41001
const childPid = 41002
const graceMs = 100

/** Only the external Win32 calls vary; tree walking and creation-time fencing stay real. */
class ControlledWindowsProcesses implements WindowsProcessInspectorInternals {
  private readonly processes = new Map<number, { parentPid: number; started: string; active: boolean }>()
  private readonly pendingStops = new Set<number>()
  holdForcedStops = false

  snapshot() {
    return [...this.processes].filter(([, state]) => state.active)
      .map(([pid, state]) => ({ pid, parentPid: state.parentPid }))
  }

  processState(pid: number) {
    const state = this.processes.get(pid)
    return state === undefined ? undefined : { started: state.started, active: state.active }
  }

  taskkill(pid: number, force: boolean): void {
    if (!force) return
    if (this.holdForcedStops) this.pendingStops.add(pid)
    else this.stopTree(pid)
  }

  connect(): void {
    this.processes.set(shellPid, { parentPid: 40000, started: 'spawned-shell', active: true })
  }

  recycle(): void {
    this.processes.set(shellPid, { parentPid: 40000, started: 'replacement-shell', active: true })
    this.processes.set(childPid, { parentPid: shellPid, started: 'unrelated-child', active: true })
  }

  closeConsole(): void {
    if (this.processes.get(shellPid)?.started === 'spawned-shell') this.stopTree(shellPid)
  }

  releaseForcedStops(): void {
    this.holdForcedStops = false
    for (const pid of this.pendingStops) this.stopTree(pid)
    this.pendingStops.clear()
  }

  private stopTree(pid: number): void {
    for (const [child, state] of this.processes) {
      if (state.active && state.parentPid === pid) this.stopTree(child)
    }
    const state = this.processes.get(pid)
    if (state !== undefined) state.active = false
  }
}

/** node-pty publishes its PID at ready_datapipe, then flushes deferred calls after first data. */
class AsyncWindowsPty implements IPty {
  pid = 0
  cols = 80
  rows = 24
  process = 'controlled-windows-shell'
  handleFlowControl = false
  private ready = false
  private readonly deferred: Array<() => void> = []
  private readonly dataListeners = new Set<(data: string) => void>()
  private readonly exitListeners = new Set<(event: { exitCode: number; signal?: number }) => void>()

  constructor(private readonly native: ControlledWindowsProcesses) {}

  readonly onData = (listener: (data: string) => void): IDisposable => {
    this.dataListeners.add(listener)
    return { dispose: () => { this.dataListeners.delete(listener) } }
  }

  readonly onExit = (listener: (event: { exitCode: number; signal?: number }) => void): IDisposable => {
    this.exitListeners.add(listener)
    return { dispose: () => { this.exitListeners.delete(listener) } }
  }

  publishPid(): void {
    this.native.connect()
    this.pid = shellPid
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data)
    if (this.pid > 0 && !this.ready) {
      this.ready = true
      for (const deferred of this.deferred.splice(0)) deferred()
    }
  }

  emitExit(): void {
    for (const listener of this.exitListeners) listener({ exitCode: 0 })
  }

  resize(cols: number, rows: number): void { this.cols = cols; this.rows = rows }
  clear(): void {}
  write(): void {}
  pause(): void {}
  resume(): void {}

  kill(signal?: string): void {
    const kill = (): void => {
      if (signal !== undefined) throw new Error('Signals not supported on windows.')
      this.native.closeConsole()
      // External taskkill and console closure need not produce a node-pty exit notification.
    }
    if (this.ready) kill()
    else this.deferred.push(kill)
  }
}

async function createProvider() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.resetModules()
  const native = new ControlledWindowsProcesses()
  const pty = new AsyncWindowsPty(native)
  vi.doMock('@deepseek-ai/dsh-lazy-require', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@deepseek-ai/dsh-lazy-require')>()
    return {
      ...actual,
      createLazyRequire: (specifier: string, parentURL: string | URL) =>
        specifier === 'node-pty' ? () => ({ spawn: () => pty }) : actual.createLazyRequire(specifier, parentURL),
    }
  })
  const { default: LocalSubprocessRuntime } = await import('../src/index.ts')
  const ctx = new Context()
  const errors = vi.spyOn(ctx.logger, 'error')
  const fiber = await ctx.plugin(LocalSubprocessRuntime)
  const runtime = ctx.subprocess as InstanceType<typeof LocalSubprocessRuntime>
  runtime.internals = { platform: 'win32' }
  const inspector = new WindowsProcessInspector(native)
  runtime.terminalInspector = inspector
  const handle: SubprocessTerminalHandle = await runtime.spawnTerminal({
    argv: ['controlled-shell'], cwd: process.cwd(), cols: 80, rows: 24, terminalType: 'dumb', graceMs,
  })
  handle.output.resume()
  return {
    native, pty, handle, inspector, fiber, errors,
    cleanup: async (): Promise<void> => {
      native.releaseForcedStops()
      pty.emitExit()
      await vi.advanceTimersByTimeAsync(graceMs * 4)
      await fiber.dispose()
      handle.output.destroy()
    },
  }
}

afterEach(() => {
  vi.doUnmock('@deepseek-ai/dsh-lazy-require')
  vi.resetModules()
  vi.useRealTimers()
})

describe('Windows asynchronous terminal allocation', () => {
  it('terminates a Windows terminal that publishes its PID after allocation without an exit notification', async () => {
    const { handle, pty, inspector, cleanup, errors } = await createProvider()
    try {
      pty.emitData('output before PID publication')
      pty.publishPid()
      pty.emitData('connected')
      const termination = handle.terminate().then(
        () => ({ status: 'quiescent' as const }),
        (error: unknown) => ({ status: 'failed' as const, error }),
      )
      await vi.advanceTimersByTimeAsync(graceMs * 3)
      await expect(termination).resolves.toEqual({ status: 'quiescent' })
      await expect(handle.done).resolves.toEqual({ exitCode: null, signal: null })
      expect(handle.pid).toBe(shellPid)
      expect(inspector.isAlive({ pid: shellPid, started: 'spawned-shell' })).toBe(false)
      expect(handle.output.readableEnded).toBe(true)
      expect(errors).not.toHaveBeenCalled()
    } finally { await cleanup() }
  })

  it('keeps provider teardown pending until an asynchronously allocated Windows terminal is quiescent', async () => {
    const { handle, pty, native, inspector, fiber, cleanup, errors } = await createProvider()
    try {
      native.holdForcedStops = true
      let disposed = false
      const disposal = fiber.dispose().then(() => { disposed = true })
      await vi.advanceTimersByTimeAsync(25)
      expect(disposed).toBe(false)
      // A PID can be published without a subsequent data event; teardown must observe it too.
      pty.publishPid()
      await vi.advanceTimersByTimeAsync(graceMs + 25)
      expect(disposed).toBe(false)
      expect(inspector.isAlive({ pid: shellPid, started: 'spawned-shell' })).toBe(true)
      native.releaseForcedStops()
      await vi.advanceTimersByTimeAsync(graceMs)
      await disposal
      expect(disposed).toBe(true)
      await expect(handle.done).resolves.toEqual({ exitCode: null, signal: null })
      expect(inspector.isAlive({ pid: shellPid, started: 'spawned-shell' })).toBe(false)
      expect(handle.output.readableEnded).toBe(true)
      expect(errors).not.toHaveBeenCalled()
    } finally { await cleanup() }
  })

  it('retries cleanup after pending PID publication exceeds the grace without losing output listeners', async () => {
    const { handle, pty, inspector, cleanup, errors } = await createProvider()
    const chunks: string[] = []
    handle.output.on('data', (chunk: Buffer) => { chunks.push(chunk.toString()) })
    try {
      await expect(handle.inspectForeground()).resolves.toBeUndefined()
      await expect(handle.inspectActivity()).resolves.toMatchObject({ state: 'unknown' })
      const first = handle.terminate().then(
        () => ({ status: 'quiescent' as const }),
        (error: unknown) => ({ status: 'failed' as const, error }),
      )
      await vi.advanceTimersByTimeAsync(graceMs)
      await expect(first).resolves.toMatchObject({
        status: 'failed', error: new Error('terminal cleanup failed; native process id is still pending'),
      })
      expect(handle.output.readableEnded).toBe(false)
      pty.emitData('late startup output')
      pty.publishPid()
      pty.emitData('connected after the first cleanup failed')
      const second = handle.terminate().then(
        () => ({ status: 'quiescent' as const }),
        (error: unknown) => ({ status: 'failed' as const, error }),
      )
      await vi.advanceTimersByTimeAsync(graceMs * 3)
      await expect(second).resolves.toEqual({ status: 'quiescent' })
      await expect(handle.done).resolves.toEqual({ exitCode: null, signal: null })
      expect(chunks.join('')).toBe('late startup outputconnected after the first cleanup failed')
      expect(inspector.isAlive({ pid: shellPid, started: 'spawned-shell' })).toBe(false)
      expect(handle.output.readableEnded).toBe(true)
      expect(errors).not.toHaveBeenCalled()
    } finally { await cleanup() }
  })

  it('finishes pending cleanup when native startup exits before publishing a PID', async () => {
    const { handle, pty, cleanup, errors } = await createProvider()
    try {
      const termination = handle.terminate()
      await vi.advanceTimersByTimeAsync(25)
      pty.emitExit()
      await vi.advanceTimersByTimeAsync(25)
      await termination
      await expect(handle.done).resolves.toEqual({ exitCode: 0, signal: null })
      await expect(handle.inspectForeground()).resolves.toBeUndefined()
      expect(handle.output.readableEnded).toBe(true)
      expect(errors).not.toHaveBeenCalled()
    } finally { await cleanup() }
  })

  it('does not rebind an asynchronously captured shell identity after PID reuse', async () => {
    const { handle, pty, native, inspector, cleanup, errors } = await createProvider()
    try {
      pty.emitData('output before PID publication')
      pty.publishPid()
      pty.emitData('connected')
      await expect(handle.inspectForeground()).resolves.toEqual({ processGroupId: shellPid, inputWaiting: false })
      native.recycle()
      pty.emitData('buffered output after the original shell exits')
      const termination = handle.terminate().then(
        () => ({ status: 'quiescent' as const }),
        (error: unknown) => ({ status: 'failed' as const, error }),
      )
      await vi.advanceTimersByTimeAsync(graceMs * 3)
      await expect(termination).resolves.toEqual({ status: 'quiescent' })
      expect(inspector.isAlive({ pid: shellPid, started: 'replacement-shell' })).toBe(true)
      expect(inspector.isAlive({ pid: childPid, started: 'unrelated-child' })).toBe(true)
      await expect(handle.done).resolves.toEqual({ exitCode: null, signal: null })
      expect(errors).not.toHaveBeenCalled()
    } finally { await cleanup() }
  })
})
