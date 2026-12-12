/** Durable explicit host selection through the real Loader and tool executor. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId, pluginRecordOf } from '@deepseek-ai/dsh-session'
import Projection from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Worlds from '@deepseek-ai/dsh-execution-world'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Environment from '@deepseek-ai/dsh-experimental-environment'
import { afterEach, expect, it } from 'vitest'
import Selection from '../src/index.ts'

const contexts: Context[] = []
let root: string | undefined
afterEach(async () => {
  for (const ctx of contexts.reverse()) await ctx.fiber.dispose()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
})

async function boot(allowHostSwitch: boolean) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projection, prompt: Prompt, llm: Llm, tools: Tools,
    fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy, directory: Directory, worlds: Worlds,
    persistence: Persistence, environments: Environment, selection: Selection }
  for (const [key, plugin] of Object.entries(modules)) ctx.loader.builtins[key] = plugin
  const config = join(root!, `cordis-${allowHostSwitch}.yml`)
  await writeFile(config, JSON.stringify(Object.keys(modules).map(name => ({ name: `cordis:${name}`,
    ...(name === 'loop' ? { config: { agents: [] } } : name === 'policy' ? { config: { mode: 'read-only' } }
      : name === 'persistence' ? { config: { root: join(root!, 'sessions') } }
        : name === 'environments' ? { config: { hosts: [{ id: 'checkout', label: 'Checkout', kind: 'local', cwd: join(root!, 'checkout') }] } }
          : name === 'selection' ? { config: { allowHostSwitch } } : {}) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  return ctx
}

it('persists trusted host and cwd, validates before commit, and enforces disabled model switching through direct execution', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-host-selection-'))
  const checkout = join(root, 'checkout')
  await mkdir(checkout)
  await mkdir(join(checkout, 'nested'))
  const ctx = await boot(false)
  const agent = await ctx.agentLoop.create(SessionId('selection-owner'), {}, { cwd: root })
  const stop = new AbortController().signal
  const selected = await ctx.toolEnvironments.set(agent, { host: 'checkout', cwd: 'nested' }, stop)
  expect(selected).toMatchObject({ host: 'checkout', cwd: join(checkout, 'nested') })
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual(selected)
  expect(ctx.workingDirectory.get(agent.session)).toBe(root)
  await ctx.sessions.flush(agent.session)
  const stored = await ctx.sessionPersistence.open(agent.id, 'read')
  try { expect((await stored.read()).events.map(pluginRecordOf).some(record => record?.type === 'plugin:tool-environment/selection')).toBe(true) }
  finally { await stored.close() }
  await expect(ctx.toolEnvironments.set(agent, { host: 'checkout', cwd: 'missing' }, stop)).rejects.toMatchObject({ code: 'ENVIRONMENT_DIRECTORY_INVALID' })
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual(selected)
  const denied = await ctx.tools.execute({ name: 'change_host', callId: ToolCallId('disabled-switch'), arguments: { host: 'local' }, agent, signal: stop })
  expect(denied.isError).toBe(true)
  expect(JSON.stringify(denied)).toContain('HOST_SWITCH_DISABLED')
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual(selected)
  const id = agent.id
  await ctx.fiber.dispose()
  contexts.pop()
  const resumed = await boot(true)
  const recovered = await resumed.agents.resume({ resumeSessionId: id })
  expect(resumed.toolEnvironments.selectionOf(recovered.agent.session)).toEqual(selected)
})
