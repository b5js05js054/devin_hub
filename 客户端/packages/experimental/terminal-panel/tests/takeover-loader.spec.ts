/** Real Loader and local PTY: the first human input permanently revokes Agent mutation. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projection from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import TerminalController from '@deepseek-ai/dsh-api-terminal-controller'
import Typert from '@deepseek-ai/dsh-typert-registry'
import type { TerminalInput } from '@deepseek-ai/dsh-api-terminal-controller'
import type { PeerId, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { afterEach, expect, it } from 'vitest'
import * as Panel from '../src/index.ts'

let ctx: Context | undefined
let root: string | undefined
afterEach(async () => {
  await ctx?.fiber.dispose()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
})

it('allows Agent reads but refuses send, signal and close after the first accepted user input', { timeout: 60_000 }, async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-panel-'))
  ctx = new Context()
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = { typert: Typert, agents: AgentRegistry, loop: AgentLoop, sessions: Sessions, projections: Projection, prompt: Prompt,
    llm: Llm, tools: Tools, fs: Fs, subprocess: Processes, sandbox: Sandbox, policy: Policy, directory: Directory,
    controller: TerminalController, panel: Panel }
  for (const [name, plugin] of Object.entries(modules)) ctx.loader.builtins[name] = plugin
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify([
    ...Object.keys(modules).filter(name => name !== 'panel').map(name => ({ name: `cordis:${name}`, ...(name === 'policy' ? { config: { mode: 'danger-full-access' } }
      : name === 'loop' ? { config: { agents: [] } } : name === 'controller' ? { config: {
        shellCandidates: [], unattendedTimeoutMs: 0, shell: { path: process.execPath, name: 'Controlled Node child',
          args: [fileURLToPath(new URL('./controlled-pty.mjs', import.meta.url))] },
      } } : {}) })),
    { id: 'panel', name: 'cordis:panel' },
  ]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const agent = await ctx.agentLoop.create(SessionId('panel-owner'), {}, { cwd: root })
  const controller = ctx.terminalController
  expect(typeof controller.openAgent, 'Agent terminals must share the existing controller').toBe('function')
  const terminal = await controller.openAgent(agent, { title: 'Agent task', cols: 80, rows: 24 }, new AbortController().signal)
  expect(terminal.info).toMatchObject({ origin: 'agent', control: 'agent' })
  const uplink = new TransformStream<TerminalInput, TerminalInput>()
  const writer = uplink.writable.getWriter()
  const attachment = new AbortController()
  const invocation: RemoteInvocation = {
    request: { namespace: 'terminal', method: 'attach', args: {} }, service: 'terminalController', signal: attachment.signal,
    peer: { id: 'panel-test' as PeerId, ctx: agent.ctx, principal: { kind: 'owner' }, interactions: 'answer', signal: attachment.signal, dispose: async () => {} },
    uplink: <In>() => uplink.readable as AsyncIterable<In>,
  }
  const stream = agent.ctx.extend({ invocation }).get('terminalController')!.attach(agent, terminal.info.id, attachment.signal)
  const reader = stream[Symbol.asyncIterator]()
  const failures: unknown[] = []
  let stage = 'opening snapshot'
  try {
    await reader.next()
    stage = 'external child readiness'
    await expect.poll(() => terminal.read({ offset: 0, count: 20, maxBytes: 4096 }).text,
      { timeout: 15_000 }).toContain('PANEL_CHILD_READY')
    stage = 'browser resize without takeover'
    await writer.write({ type: 'resize', sequence: 1, cols: 90, rows: 24 })
    await expect.poll(() => terminal.info.cols).toBe(90)
    expect(terminal.info.control).toBe('agent')
    stage = 'first human input'
    await writer.write({ type: 'write', sequence: 2, data: 'human-control\r' })
    await expect.poll(() => terminal.info.control).toBe('user')
    await expect.poll(() => terminal.read({ offset: 0, count: 20, maxBytes: 4096 }).text,
      { timeout: 15_000 }).toContain('PANEL_CHILD_RECEIVED:human-control')
    stage = 'Agent mutation refusal'
    await expect(terminal.write('echo must-not-run\r', new AbortController().signal)).rejects.toMatchObject({ code: 'TERMINAL_USER_CONTROL' })
    await expect(terminal.signal('SIGINT')).rejects.toMatchObject({ code: 'TERMINAL_USER_CONTROL' })
    await expect(terminal.close()).rejects.toMatchObject({ code: 'TERMINAL_USER_CONTROL' })
    stage = 'user terminal read-only tools'
    const result = await ctx.tools.execute({ name: 'user_terminal_list', callId: ToolCallId('list'), arguments: {}, agent, signal: new AbortController().signal })
    expect(result.isError).toBe(false)
    expect(JSON.stringify(result)).toContain('Agent task')
    expect(controller.readScreen(agent, terminal.info.id, { offset: 0, count: 20, maxBytes: 4096 }).text).toEqual(expect.any(String))
    stage = 'all main assertions completed'
  } catch (error) {
    failures.push(new Error(`Terminal assertions failed during ${stage}; pid=${terminal.pid}`, { cause: error }))
  } finally {
    try {
      await writer.write({ type: 'write', sequence: 3, data: 'PANEL_CHILD_STOP\r' })
      await expect.poll(() => terminal.info.state, { timeout: 15_000 }).toBe('exited')
      expect(terminal.info.exitCode).toBe(0)
    } catch (error) {
      failures.push(new Error(`External PTY child did not exit normally; stage=${stage}; pid=${terminal.pid}`, { cause: error }))
    }
    attachment.abort()
    for (const [name, close] of [
      ['input writer', () => writer.close()],
      ['output reader', () => reader.return?.()],
      ['owned terminal', () => controller.close(agent, terminal.info.id)],
    ] as const) {
      try { await close() }
      catch (error) { failures.push(new Error(`Terminal cleanup failed for ${name}; stage=${stage}; pid=${terminal.pid}`, { cause: error })) }
    }
  }
  if (failures.length > 0) throw new AggregateError(failures, `Terminal fixture failed; stage=${stage}; pid=${terminal.pid}`)
})
