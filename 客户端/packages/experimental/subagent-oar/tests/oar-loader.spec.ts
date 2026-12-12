/** Scripted OAR runtime through the public Loader/provider/tool path; no native CLI. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import { defaultRuntimes } from '@botiverse/oar'
import { scriptedRuntime } from '@botiverse/oar/testing'
import type { SessionOptions } from '@botiverse/oar'

async function host(sharedBudget?: Record<string, number>) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-oar-loader-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true }) })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  const base = scriptedRuntime({ turn(turn) { turn.say('external answer') } })
  const selected = defaultRuntimes.require('codex')
  const options: SessionOptions[] = []
  vi.spyOn(selected, 'installation').mockResolvedValue({ kind: 'available', via: 'bundled' })
  vi.spyOn(selected, 'session').mockImplementation(async (installation, value) => {
    options.push(value)
    return base.session(installation, value)
  })
  const configPath = join(directory, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { name: 'cordis:persistence', config: { root: join(directory, 'sessions') } },
    { name: 'cordis:loop', config: { agents: [] } }, { name: 'cordis:subagents', config: { sharedBudget } },
    { id: 'oar', name: pathToFileURL(join(import.meta.dirname, '../src/index.ts')).href,
      config: { runtime: 'codex', model: 'native-model', providerName: 'native' } },
    { id: 'oar-tool', name: pathToFileURL(join(import.meta.dirname, '../../tool-subagent-oar/src/index.ts')).href,
      config: { providers: { review: 'native' } } },
  ]))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, persistence: Jsonl, loop: AgentLoop, subagents: Subagents })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root') })
  ctx.on('agent/pre-step', async () => ({ kind: 'reject' }))
  const execute = () => ctx.tools.execute({ name: 'subagent_oar', agent, callId: ToolCallId('external'),
    arguments: { runtime: 'review', description: 'review', prompt: 'answer independently' }, signal: new AbortController().signal })
  return { ctx, agent, execute, options }
}

it('executes one configured external runtime and persists a one-shot catalog and completion notice', async () => {
  const { ctx, agent, execute, options } = await host()
  const result = await execute()
  expect(result.isError).toBe(false)
  await ctx.subagents.waitForChildren(agent)
  expect(options).toMatchObject([{ model: 'native-model' }])
  expect(agent.session.snapshotEvents().filter(event => event.type === 'subagent/catalog').map(event => event.data))
    .toMatchObject([{ mode: 'external', label: 'review' }])
  expect(agent.session.snapshotEvents().filter(event => event.type === 'agent/inbox/spliced')
    .flatMap(event => event.data.inserted).some(message => JSON.stringify(message).includes('external answer'))).toBe(true)
})

it('refuses external execution before native startup when shared budget cannot meter it', async () => {
  const { execute, options } = await host({ maxRequests: 3 })
  const result = await execute()
  expect(result.isError).toBe(true)
  expect(result.error?.info?.code).toBe('SHARED_BUDGET_EXTERNAL')
  expect(options).toEqual([])
})

it('disposes only the contributing OAR provider and tool on Loader unload', async () => {
  const { ctx } = await host()
  expect(ctx.subagents.getProvider('native')).toBeDefined()
  expect(ctx.tools.get('subagent_oar')).toBeDefined()
  const entries = [...ctx.loader.entries()]
  await entries.find(entry => entry.options.id === 'oar-tool')!.fiber!.dispose()
  await entries.find(entry => entry.options.id === 'oar')!.fiber!.dispose()
  expect(ctx.tools.get('subagent_oar')).toBeUndefined()
  expect(ctx.subagents.getProvider('native')).toBeUndefined()
})
