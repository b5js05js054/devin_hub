/** Durable selection is consumed through explicit execution worlds, never ambient service replacement. */
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, symbols } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projection from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Worlds from '@deepseek-ai/dsh-execution-world'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import Environment from '@deepseek-ai/dsh-experimental-environment'
import { expect, it, onTestFinished } from 'vitest'
import Selection from '../src/index.ts'

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-selection-world-')))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const checkout = join(root, 'checkout')
  await mkdir(checkout)
  await writeFile(join(root, 'same.txt'), 'host-only')
  await writeFile(join(checkout, 'same.txt'), 'checkout-only')
  await ctx.plugin(Loader)
  const modules = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projection, prompt: Prompt, llm: Llm, tools: Tools,
    fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy, directory: Directory, worlds: Worlds,
    environments: Environment, selection: Selection, files: ToolFs }
  Object.assign(ctx.loader.builtins, { include: Include, ...modules })
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify(Object.keys(modules).map(name => ({ name: `cordis:${name}`, id: name,
    ...(name === 'loop' ? { config: { agents: [] } } : name === 'policy' ? { config: { mode: 'read-only' } }
      : name === 'environments' ? { config: { hosts: [{ id: 'checkout', label: 'Checkout', kind: 'local', cwd: checkout }] } }
        : name === 'selection' ? { config: { allowHostSwitch: false } }
          : name === 'files' ? { config: { readImage: false } } : {}) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)).toEqual([])
  const agent = await ctx.agentLoop.create(SessionId('selected-world-owner'), {}, { cwd: root })
  const signal = new AbortController().signal
  const read = (id: string) => ctx.tools.execute({ name: 'read', callId: ToolCallId(id),
    arguments: { file_path: 'same.txt' }, agent, signal })
  return { ctx, root, checkout, agent, signal, read }
}

it('reads the selected directory without rebinding Host services or the original sandbox root', async () => {
  const { ctx, root, checkout, agent, signal, read } = await fixture()
  const original = (fs: FileSystem): FileSystem => (fs as FileSystem & { [symbols.original]?: FileSystem })[symbols.original] ?? fs
  const hostFs = original(ctx.fs)
  await ctx.toolEnvironments.set(agent, { host: 'checkout' }, signal)
  const result = await read('selected-read')
  expect(result.isError).toBe(false)
  expect(JSON.stringify(result.content)).toContain('checkout-only')
  expect(JSON.stringify(result.content)).not.toContain('host-only')
  expect(original(ctx.fs) === hostFs).toBe(true)
  expect(ctx.workingDirectory.get(agent.session)).toBe(root)
  ctx.tools.register(defineTool({
    name: 'world_policy_probe', description: 'Observe the current execution world.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      const world = await ctx.executionWorlds.resolve(exec)
      return JSON.stringify({ cwd: world.cwd, policy: world.sandboxPolicy })
    },
  }))
  const policy = await ctx.tools.execute({ name: 'world_policy_probe', callId: ToolCallId('paired-policy'), arguments: {}, agent, signal })
  expect(policy.isError).toBe(false)
  expect(policy.content).toEqual([{ type: 'text', text: JSON.stringify({ cwd: checkout,
    policy: { mode: 'read-only', workspaceRoot: root, sessionId: agent.id } }) }])
})

it('keeps a captured host for nested calls while later root calls use the new committed selection', async () => {
  const { ctx, agent, signal, read } = await fixture()
  await ctx.toolEnvironments.set(agent, { host: 'checkout' }, signal)
  ctx.tools.register(defineTool({
    name: 'selection_nested_probe', description: 'Change selection after root capture and read through its nested token.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(_args, exec) {
      await ctx.toolEnvironments.set(agent, { host: 'local' }, exec.signal)
      const nested = await ctx.tools.execute({ name: 'read', callId: ToolCallId('nested-read'),
        arguments: { file_path: 'same.txt' }, agent, signal: exec.signal, parent: exec.token })
      return JSON.stringify(nested)
    },
  }))
  const nested = await ctx.tools.execute({ name: 'selection_nested_probe', callId: ToolCallId('captured-root'),
    arguments: {}, agent, signal })
  expect(nested.isError).toBe(false)
  expect(JSON.stringify(nested.content)).toContain('checkout-only')
  expect(JSON.stringify(nested.content)).not.toContain('host-only')
  const later = await read('new-root')
  expect(later.isError).toBe(false)
  expect(JSON.stringify(later.content)).toContain('host-only')
})

it('refuses a removed selected provider instead of reading the Host fallback', async () => {
  const { ctx, checkout, agent, signal, read } = await fixture()
  const world = await ctx.environments.open(ctx.environments.id('checkout'), signal)
  const unregister = ctx.environments.register({ id: ctx.environments.id('temporary'), label: 'Temporary', kind: 'local' },
    async () => world)
  await ctx.toolEnvironments.set(agent, { host: 'temporary', cwd: checkout }, signal)
  unregister()
  const result = await read('removed-provider')
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('ENVIRONMENT_UNAVAILABLE')
  expect(JSON.stringify(result.content)).not.toContain('host-only')
})

it('refuses reads after its required selection projection is unregistered instead of choosing the local directory', async () => {
  const { ctx, agent } = await fixture()
  const selections = ctx.toolEnvironments
  const entry = [...ctx.loader.entries()].find(value => value.options.id === 'selection')
  expect(entry?.fiber).toBeDefined()
  await entry!.fiber!.dispose()
  expect(ctx.sessionProjections.stateOf(agent.session, 'toolEnvironment')).toBeUndefined()
  expect(() => selections.selectionOf(agent.session)).toThrow(expect.objectContaining({ code: 'HOST_SELECTION_UNAVAILABLE' }))
})
