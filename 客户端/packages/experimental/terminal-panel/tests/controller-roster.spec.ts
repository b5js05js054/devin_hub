/** Committed terminal roster observations and Host-owned rendered screen marks. */
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { panelFixture } from './panel-fixture.ts'

it('streams committed whole rosters without creating an Agent or a process for an offline Session', async () => {
  const f = await panelFixture()
  const controller = f.ctx.terminalController
  expect(typeof controller.watch, 'The production controller must expose roster observation').toBe('function')
  const stop = new AbortController()
  const offline = SessionId('offline-session')
  const roster = controller.watch(offline, stop.signal)[Symbol.asyncIterator]()
  try {
    expect(await roster.next()).toEqual({ done: false, value: [] })
    expect(f.ctx.agents.get(offline)).toBeUndefined()
    expect(f.processes.allocations).toEqual([])
    const pending = roster.next()
    stop.abort()
    expect((await pending).done).toBe(true)
    expect(f.processes.allocations).toEqual([])
  } finally { stop.abort(); await roster.return?.() }
})

it('publishes committed create, rename, exit and successful removal while cancellation leaves the PTY alive', async () => {
  const f = await panelFixture()
  const controller = f.ctx.terminalController
  expect(typeof controller.watch).toBe('function')
  const stop = new AbortController()
  const roster = controller.watch(f.agent.id, stop.signal)[Symbol.asyncIterator]()
  try {
    expect(await roster.next()).toEqual({ done: false, value: [] })
    const committed = roster.next()
    const terminal = await controller.openAgent(f.agent, { title: 'Committed', cols: 10, rows: 4 }, new AbortController().signal)
    expect(await committed).toMatchObject({ done: false, value: [{ id: terminal.info.id, title: 'Committed', origin: 'agent' }] })
    const renamed = roster.next()
    controller.rename(f.agent, terminal.info.id, 'Renamed')
    expect(await renamed).toMatchObject({ done: false, value: [{ id: terminal.info.id, title: 'Renamed' }] })
    const exited = roster.next()
    await f.processes.allocations[0]!.handle.terminate()
    expect(await exited).toMatchObject({ done: false, value: [{ id: terminal.info.id, state: 'exited', exitCode: 0 }] })
    const removed = roster.next()
    await controller.close(f.agent, terminal.info.id)
    expect(await removed).toEqual({ done: false, value: [] })
    await controller.openAgent(f.agent, { title: 'Keep alive', cols: 10, rows: 4 }, new AbortController().signal)
    stop.abort()
    await roster.return?.()
    expect(f.processes.allocations[1]!.handle.ended).toBe(false)
    expect(controller.list(f.agent.id)).toMatchObject([{ title: 'Keep alive', state: 'running' }])
  } finally { stop.abort(); await roster.return?.() }
})

it('does not leak another Session mutation or raw terminal output into the roster stream', async () => {
  const f = await panelFixture()
  const controller = f.ctx.terminalController
  expect(typeof controller.watch).toBe('function')
  const terminal = await controller.openAgent(f.agent, { title: 'Visible', cols: 10, rows: 4 }, new AbortController().signal)
  const stop = new AbortController()
  const watch = controller.watch(f.agent.id, stop.signal)[Symbol.asyncIterator]()
  const otherStop = new AbortController()
  const other = controller.watch(SessionId('other-session'), otherStop.signal)[Symbol.asyncIterator]()
  try {
    expect((await watch.next()).value).toMatchObject([{ id: terminal.info.id }])
    expect(await other.next()).toEqual({ done: false, value: [] })
    const pending = watch.next()
    f.processes.allocations[0]!.handle.output.write('raw-output-only')
    await terminal.drain()
    controller.rename(f.agent, terminal.info.id, 'Last committed title')
    const next = await pending
    expect(next.value).toMatchObject([{ title: 'Last committed title' }])
    expect(JSON.stringify(next.value)).not.toContain('raw-output-only')
    const unchanged = other.next()
    otherStop.abort()
    expect((await unchanged).done).toBe(true)
  } finally { stop.abort(); otherStop.abort(); await watch.return?.(); await other.return?.() }
})

it('marks rendered logical lines through wrapping, carriage returns and scrollback loss without a screen-string diff', async () => {
  const f = await panelFixture()
  const terminal = await f.ctx.terminalController.openAgent(f.agent, { title: 'Marks', cols: 6, rows: 3 }, new AbortController().signal)
  const handle = f.processes.allocations[0]!.handle
  await expect.poll(() => terminal.read({ offset: 0, count: 100, maxBytes: 4096 }).text).toContain('PANEL_TRANSPORT_READY')
  expect(typeof terminal.mark, 'Incremental output must use a Host-owned emulator mark').toBe('function')
  const mark = terminal.mark()
  try {
    handle.output.write('abcdefghi\r\nnext')
    await expect.poll(() => mark.lines().lines.join('\n')).toBe('abcdefghi\nnext')
    handle.output.write('\rDONE')
    await expect.poll(() => mark.lines().lines.join('\n')).toBe('abcdefghi\nDONE')
    handle.output.write('\r\n' + 'trim\r\n'.repeat(30))
    await expect.poll(() => mark.lines().truncated).toBe(true)
    expect(mark.lines().lines.join('\n')).not.toContain('PANEL_TRANSPORT_READY')
  } finally { mark.dispose() }
  await f.ctx.terminalController.close(f.agent, terminal.info.id)
  expect(() => terminal.mark()).toThrow()
})
