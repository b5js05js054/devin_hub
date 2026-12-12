/** Tree names, authority and cold delivery through a real Loader composition. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as Control from '@deepseek-ai/dsh-tool-subagent-control'
import * as List from '@deepseek-ai/dsh-tool-subagent-control/src/list-agents.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import Subagents from '../src/index.ts'
import { TestSessionQuery } from './test-session-query.ts'
import { loadStoredSession, seedStoredSession } from './persistence-helpers.ts'

async function host(sharedBudget?: Record<string, number>, storage?: string) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-tree-loader-'))
  const ctx = new Context()
  const gates = new Map<SessionId, Promise<void>>()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(directory, { recursive: true, force: true }) })
  const root = storage ?? join(directory, 'sessions')
  const config = join(directory, 'cordis.yml')
  await writeFile(config, JSON.stringify([
    { name: 'cordis:persistence', config: { root } },
    { name: 'cordis:query' }, { name: 'cordis:loop', config: { agents: [] } },
    { name: 'cordis:subagents', config: { maxDepth: 8, sharedBudget } },
    { name: 'cordis:spawn', config: { providerName: 'spawn' } },
    { id: 'control', name: 'cordis:control' }, { id: 'list', name: 'cordis:list' },
  ]))
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, persistence: Jsonl, query: TestSessionQuery,
    loop: AgentLoop, subagents: Subagents, spawn: Spawn, control: Control, list: List })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  const adapter = new MockAdapter(Array.from({ length: 40 }, () => textResponse('done')))
  ctx.llm.registerAdapter(['fixture'], adapter)
  ctx.on('agent/pre-step', async ({ agent }, next) => { await gates.get(agent.id); return next() })
  const options = { provider: 'fixture', model: 'initial', maxTokens: 321 }
  const { agent: lead } = storage === undefined
    ? await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
    : await ctx.agents.resume({ resumeSessionId: SessionId('root'), agentOptions: options })
  let call = 0
  const execute = (agent: Agent, name: string, args: Record<string, string>) => ctx.tools.execute({
    agent, name, arguments: args, callId: ToolCallId(`tree-${++call}`), signal: new AbortController().signal,
  })
  const start = (parent: Agent, id: string, name?: string) => ctx.subagents.startActivation({
    provider: 'spawn', childId: SessionId(id), label: id, delivery: 'caller', signal: new AbortController().signal,
    ...(name === undefined ? {} : { name }), request: { parent, prompt: [{ type: 'text', text: id }] },
  })
  return { ctx, lead, adapter, gates, start, execute, root }
}

it('persists unique default and requested names in creation order', async () => {
  const { ctx, lead, start } = await host()
  const children = await Promise.all([start(lead, 'first'), start(lead, 'second'), start(lead, 'named', 'review')])
  await Promise.all(children.map(child => child.result))
  expect(Object.fromEntries((await ctx.subagents.listChildren(lead.id)).map(row => [row.id, row.name])))
    .toEqual({ first: 'agent-1', second: 'agent-2', named: 'review' })
  await ctx.sessions.flush(lead.session)
  expect(Object.fromEntries((await loadStoredSession(ctx.sessionPersistence, lead.id)).events
    .filter(event => event.type === 'subagent/catalog').map(event => [event.data.childId, 'name' in event.data ? event.data.name : undefined])))
    .toEqual({ first: 'agent-1', second: 'agent-2', named: 'review' })
})

it('delivers a named sibling message to its cold conversation with the real sender recorded', async () => {
  const { ctx, lead, gates, start, execute } = await host()
  const release = Promise.withResolvers<void>()
  gates.set(SessionId('left'), release.promise)
  onTestFinished(() => release.resolve())
  const left = await start(lead, 'left', 'review')
  const sender = ctx.agents.get(left.childId)!
  const right = await start(lead, 'right', 'build')
  await right.result
  const result = await execute(sender, 'send_message', { agent: 'build', message: 'check the exported file' })
  expect(result.isError).toBe(false)
  await vi.waitFor(() => expect(ctx.agents.get(right.childId)).toBeUndefined())
  const events = (await loadStoredSession(ctx.sessionPersistence, right.childId)).events
  expect(events.filter(event => event.type === 'user/message' && event.data.source.kind === 'agent-message')
    .map(event => event.data)).toMatchObject([{ source: { senderSessionId: 'left' },
    content: expect.arrayContaining([{ type: 'text', text: 'check the exported file' }]) }])
  release.resolve()
  await left.result
})

it('lists the complete tree from a descendant, including lead and nested paths', async () => {
  const { ctx, lead, gates, start, execute } = await host()
  const release = Promise.withResolvers<void>()
  gates.set(SessionId('branch'), release.promise)
  onTestFinished(() => release.resolve())
  const branch = await start(lead, 'branch', 'review')
  const caller = ctx.agents.get(branch.childId)!
  await (await start(caller, 'leaf', 'tests')).result
  const result = await execute(caller, 'list_agents', { scope: 'tree' })
  expect(result.isError).toBe(false)
  expect(result.content).toEqual(expect.arrayContaining([expect.objectContaining({
    type: 'text', text: expect.stringContaining('review/tests'),
  })]))
  expect(result.content).toEqual(expect.arrayContaining([expect.objectContaining({
    type: 'text', text: expect.stringContaining('lead'),
  })]))
  release.resolve()
  await branch.result
})

it('inherits a selected but not yet requested model without dropping token controls', async () => {
  const { ctx, lead, adapter, start } = await host()
  lead.model!.select({ provider: 'fixture', model: 'selected' })
  await (await start(lead, 'selected-child')).result
  expect(adapter.requests[0]).toMatchObject({ model: 'selected', maxTokens: 321 })
  expect((await loadStoredSession(ctx.sessionPersistence, SessionId('selected-child'))).events
    .find(event => event.type === 'subagent/descriptor')?.data).toMatchObject({ agentModel: 'selected' })
})

it('rejects a forged cold child parent header that has no parent catalog membership', async () => {
  const { ctx, lead, execute } = await host()
  const id = SessionId('forged')
  const forged = Session.create(id, undefined, { ...Session.create(id).header,
    origin: 'subagent', parentSession: lead.id, delegationDepth: 1 })
  forged.append('subagent/descriptor', { version: 3, mode: 'continuable', provider: 'spawn', label: 'forged' })
  await seedStoredSession(ctx.sessionPersistence, forged.header, forged.snapshotEvents())
  const result = await execute(lead, 'send_message', { agent_id: 'forged', message: 'must not run' })
  expect(result.isError).toBe(true)
  expect(result.error?.info?.code).toBe('UNAUTHORIZED')
  expect(ctx.agents.get(forged.id)).toBeUndefined()
})

it('denies cold recovery under the persisted root request budget before provider I/O', async () => {
  const first = await host({ maxRequests: 1 })
  await (await first.start(first.lead, 'budget-child', 'review')).result
  await first.ctx.sessions.flush(first.lead.session)
  await first.ctx.fiber.dispose()
  const second = await host({ maxRequests: 1 }, first.root)
  const result = await second.execute(second.lead, 'send_message', { agent: 'review', message: 'must be denied' })
  expect(result.isError).toBe(true)
  expect(result.error?.info?.code).toBe('SHARED_BUDGET_REQUESTS')
  expect(second.adapter.requests).toHaveLength(0)
  expect(second.ctx.agents.get(SessionId('budget-child'))).toBeUndefined()
})
