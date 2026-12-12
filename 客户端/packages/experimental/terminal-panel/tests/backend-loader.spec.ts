/** Actual tools, registry, controller and screen; only the external PTY is controlled. */
import { join } from 'node:path'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { TerminalInput, WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller'
import type { PeerId, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { expect, it } from 'vitest'
import { panelFixture } from './panel-fixture.ts'

function openedId(result: ToolExecutionResult): string {
  expect(result.isError, JSON.stringify(result.content)).toBe(false)
  if (result.isError || typeof result.value !== 'object' || result.value === null || Array.isArray(result.value)
    || typeof result.value.sessionId !== 'string') throw new Error('terminal_open must return its canonical identity')
  return result.value.sessionId
}

async function human(f: Awaited<ReturnType<typeof panelFixture>>, id: WebTerminalId) {
  let controller!: ReadableStreamDefaultController<TerminalInput>
  const source = new ReadableStream<TerminalInput>({ start(value) { controller = value } })
  const inputReader = source.getReader()
  const input: AsyncIterable<TerminalInput> = { [Symbol.asyncIterator]: () => ({
    async next() { const item = await inputReader.read(); return item.done ? { done: true, value: undefined } : { done: false, value: item.value } },
    async return() { await inputReader.cancel(); return { done: true, value: undefined } },
  }) }
  const stop = new AbortController()
  const invocation: RemoteInvocation = {
    request: { namespace: 'terminal', method: 'attach', args: {} }, service: 'terminalController', signal: stop.signal,
    peer: { id: 'panel-browser' as PeerId, ctx: f.agent.ctx, principal: { kind: 'owner' }, interactions: 'answer',
      signal: stop.signal, dispose: async () => {} },
    uplink: <In>() => input as AsyncIterable<In>,
  }
  const controllerService = f.agent.ctx.extend({ invocation }).get('terminalController')!
  const reader = controllerService.attach(f.agent, id, stop.signal)[Symbol.asyncIterator]()
  await reader.next()
  return { push: (value: TerminalInput) => controller.enqueue(value),
    close: async () => { stop.abort(); await reader.return?.() } }
}

it('opens through the production tool into the committed roster and excludes earlier screen lines from the next send', async () => {
  const f = await panelFixture()
  const result = await f.call('terminal_open', { type: 'panel', name: 'Visible task', cwd: 'nested' })
  const id = openedId(result)
  expect(JSON.stringify(result.content)).toContain('PANEL_TRANSPORT_READY')
  const roster = f.ctx.terminalController.list(f.agent.id)
  expect(roster).toMatchObject([{ title: 'Visible task', origin: 'agent', control: 'agent', cwd: join(f.root, 'nested') }])
  const allocation = f.processes.allocations[0]!
  expect(allocation.spec.cwd).toBe(join(f.root, 'nested'))
  allocation.handle.onWrite = () => { allocation.handle.output.write('ONLY_THIS_SEND\r\n') }
  const sent = await f.call('terminal_send', { sessionId: id, text: 'first', submit: true })
  expect(sent).toMatchObject({ isError: false, value: { kind: 'foreground', waitReason: 'stdin_read',
    sessionStatus: { kind: 'running' }, viewport: 'ONLY_THIS_SEND\n' } })
  expect(JSON.stringify(sent.content)).not.toContain('PANEL_TRANSPORT_READY')
  expect(await f.call('terminal_close', { sessionId: id })).toMatchObject({ isError: false, value: { outcome: 'closed' } })
  expect(f.ctx.terminalController.list(f.agent.id)).toEqual([])
  expect(allocation.handle.ended).toBe(true)
})

it('keeps the taken-over process readable and refuses model close instead of returning closed', async () => {
  const f = await panelFixture()
  const id = openedId(await f.call('terminal_open', { type: 'panel' }))
  const web = f.ctx.terminalController.list(f.agent.id)[0]!
  const browser = await human(f, web.id)
  try {
    browser.push({ type: 'write', sequence: 1, data: 'human-command\r' })
    await expect.poll(() => f.ctx.terminalController.list(f.agent.id)[0]?.control).toBe('user')
    for (const [name, args] of [
      ['terminal_send', { sessionId: id, text: 'MUST_NOT_WRITE' }],
      ['terminal_signal', { sessionId: id, signal: 'SIGINT' }],
      ['terminal_close', { sessionId: id }],
    ] as const) expect(await f.call(name, args)).toMatchObject({ isError: true, error: { info: { code: 'TERMINAL_USER_CONTROL' } } })
    expect(await f.call('terminal_read', { sessionId: id })).toMatchObject({ isError: false })
    expect(f.ctx.terminals.list(f.agent)).toMatchObject([{ sessionId: id, status: { kind: 'running' } }])
    expect(f.processes.allocations[0]!.handle.writes).toEqual(['human-command\r'])
    await f.panelFiber!.dispose()
    await expect(f.registryFiber.dispose()).resolves.toBeUndefined()
    expect(f.processes.allocations[0]!.handle.ended).toBe(false)
    expect(f.ctx.terminalController.list(f.agent.id)).toMatchObject([{ id: web.id, control: 'user' }])
  } finally { await browser.close() }
  await f.agent.ctx.fiber.dispose()
  expect(f.processes.allocations[0]!.handle.ended).toBe(true)
  expect(f.ctx.terminalController.list(f.agent.id)).toEqual([])
})

it('rejects a selected world with the same filesystem but no captured PTY without calling Host process allocation', async () => {
  const f = await panelFixture()
  f.ctx.executionWorlds.register(() => async () => ({ fs: f.ctx.fs, cwd: f.root,
    sandboxPolicy: { mode: 'danger-full-access', workspaceRoot: f.root } }))
  const result = await f.call('terminal_open', { type: 'panel' })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'WORLD_CAPABILITY_UNAVAILABLE' } } })
  expect(f.ctx.terminalController.list(f.agent.id)).toEqual([])
  expect(f.processes.allocations).toEqual([])
})

it('inherits a captured missing PTY even when a parent clears the selection before nested terminal_open', async () => {
  const f = await panelFixture()
  let selected = true
  f.ctx.executionWorlds.register(() => selected ? async () => ({ fs: f.ctx.fs, cwd: f.root }) : undefined)
  f.ctx.tools.register(defineTool({
    name: 'nested_panel_open', description: 'Open through a captured execution tree.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      selected = false
      const result = await f.ctx.tools.execute({ name: 'terminal_open', arguments: { type: 'panel' },
        callId: ToolCallId('nested-panel'), agent: f.agent, parent: exec.token, signal: exec.signal })
      return JSON.stringify(result)
    },
  }))
  const result = await f.call('nested_panel_open')
  expect(result.isError).toBe(false)
  expect(JSON.stringify(result.content)).toContain('WORLD_CAPABILITY_UNAVAILABLE')
  expect(f.processes.allocations).toEqual([])
})

it('does not publish model success from pid alone and cleans a cancelled silent startup without signalling', async () => {
  const f = await panelFixture()
  expect(f.ctx.terminals.listBackends()).toContain('panel')
  f.processes.autoReady = false
  const stop = new AbortController()
  const opening = f.call('terminal_open', { type: 'panel' }, stop.signal)
  const handle = await f.processes.allocated.promise
  handle.pid = 411
  handle.inputWaiting = true
  stop.abort(new Error('User cancelled silent startup'))
  expect(await opening).toMatchObject({ isError: true })
  expect(f.ctx.terminals.list(f.agent)).toEqual([])
  expect(f.ctx.terminalController.list(f.agent.id)).toEqual([])
  expect(handle.ended).toBe(true)
  expect(handle.signals).toEqual([])
})

it('cancels a wait after takeover without SIGINT or a false session_exit', async () => {
  const f = await panelFixture()
  const id = openedId(await f.call('terminal_open', { type: 'panel' }))
  const handle = f.processes.allocations[0]!.handle
  handle.inputWaiting = false
  handle.foregroundPgid = 812
  const entered = Promise.withResolvers<void>()
  const accepted = Promise.withResolvers<void>()
  handle.onWrite = async (data) => { if (data === 'busy-command\r') { entered.resolve(); await accepted.promise } }
  const browser = await human(f, f.ctx.terminalController.list(f.agent.id)[0]!.id)
  const stop = new AbortController()
  const sending = f.call('terminal_send', { sessionId: id, text: 'busy-command' }, stop.signal)
  await entered.promise
  try {
    browser.push({ type: 'write', sequence: 1, data: 'human-command\r' })
    accepted.resolve()
    await expect.poll(() => f.ctx.terminalController.list(f.agent.id)[0]?.control).toBe('user')
    stop.abort(new Error('Stop waiting, not the user process'))
    expect(await sending).toMatchObject({ isError: true })
    expect(handle.signals).toEqual([])
    expect(handle.ended).toBe(false)
    expect(f.ctx.terminals.list(f.agent)).toMatchObject([{ status: { kind: 'running' } }])
  } finally { accepted.resolve(); await browser.close() }
})

it('bounds complete UTF-8 user-terminal results including metadata and hostile control characters', async () => {
  const f = await panelFixture()
  openedId(await f.call('terminal_open', { type: 'panel' }))
  const web = f.ctx.terminalController.list(f.agent.id)[0]!
  const browser = await human(f, web.id)
  try {
    browser.push({ type: 'write', sequence: 1, data: 'mine\r' })
    await expect.poll(() => f.ctx.terminalController.list(f.agent.id)[0]?.control).toBe('user')
    const handle = f.processes.allocations[0]!.handle
    handle.output.write(('界' + String.fromCharCode(34, 92)).repeat(200) + '\r\n')
    await expect.poll(() => f.ctx.terminalController.readScreen(f.agent, web.id, { offset: 0, count: 500, maxBytes: 4096 }).text).toContain('界')
    const read = await f.call('user_terminal_read', { id: web.id, lines: 500 })
    expect(read.isError).toBe(false)
    const complete = read.content.map(block => block.type === 'text' ? block.text : '').join('')
    expect(Buffer.byteLength(complete, 'utf8')).toBeLessThanOrEqual(256)
    expect(complete).not.toContain('�')
  } finally { await browser.close() }
})
