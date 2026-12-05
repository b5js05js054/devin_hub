/** Shared admission through Loader, a user turn, the model, and the delegation executor. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, type LlmAdapter } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { adapter as messagesAdapter, chunks, MODEL } from '../../../llm/llm-deepseek/tests/helpers.ts'
import { mockServer, textEvents } from '../../../llm/llm-deepseek/tests/mock-server.ts'
import * as Delegation from '../../tool-subagent/src/index.ts'
import Subagents from '../src/index.ts'
import { loadStoredSession, seedStoredSession } from './persistence-helpers.ts'

async function host(sharedBudget: Record<string, number> | undefined, adapter: LlmAdapter, storage?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-budget-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  const root = storage ?? join(dir, 'sessions')
  const configPath = join(dir, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { name: 'cordis:persistence', config: { root } },
    { name: 'cordis:loop', config: { agents: [] } },
    { name: 'cordis:subagents', config: { sharedBudget } },
    { name: 'cordis:spawn', config: { providerName: 'spawn' } },
    { name: 'cordis:delegate', config: { provider: 'spawn' } },
  ]))
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, loop: AgentLoop, subagents: Subagents,
    persistence: Jsonl, spawn: Spawn, delegate: Delegation })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  ctx.llm.registerAdapter(['fixture'], adapter)
  return { ctx, root }
}

async function durableEvents(ctx: Context, agent: Agent) {
  await ctx.sessions.flush(agent.session)
  return (await loadStoredSession(ctx.sessionPersistence, agent.id)).events
}

const options = { provider: 'fixture', model: 'model' }
async function ask(agent: Agent) {
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Review the sample.' }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

it('refuses the model-requested child and next provider call when the parent spent the last request', async () => {
  const adapter = new MockAdapter([
    toolCallResponse('delegate', 'subagent', { description: 'Review sample', prompt: 'Check sample.' }),
    textResponse('extra'), textResponse('done'),
  ])
  const { ctx } = await host({ maxRequests: 1 }, adapter)
  const { agent: parent } = await ctx.agents.create({ sessionId: SessionId('parent'), agentOptions: options })
  await ask(parent)
  await ctx.subagents.waitForChildren(parent)
  expect(adapter.requests.map(request => request.sessionId)).toEqual([parent.id])
  const log = await durableEvents(ctx, parent)
  expect(log.find(event => event.type === 'tool/result')?.data.error?.code).toBe('SHARED_BUDGET_REQUESTS')
  expect(log.find(event => event.type === 'turn/end')?.data).toMatchObject({
    turn: 1, reason: { kind: 'error', error: { code: 'SHARED_BUDGET_REQUESTS' } },
  })
  expect(log.filter(event => event.type === 'subagent/catalog')).toEqual([])
  expect(ctx.agents.list()).toEqual([parent])
  expect(await ctx.subagents.waitForChildren(parent)).toBe(false)
})

class WindowAdapter extends MockAdapter {
  override async resolveModel(provider: string, model: string) {
    return { ...await super.resolveModel(provider, model), context: { contextWindow: 100 } }
  }
}

it('gives only one simultaneous child the remaining request before either reaches the adapter', async () => {
  const adapter = new MockAdapter([textResponse('done')])
  const { ctx } = await host({ maxRequests: 1 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const release = Promise.withResolvers<undefined>()
  ctx.on('agent/pre-step', async (_info, next) => { await release.promise; return next() })
  try {
    const results = await Promise.allSettled([start(ctx, agent, 'left'), start(ctx, agent, 'right')])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')?.reason).toMatchObject({ code: 'SHARED_BUDGET_REQUESTS' })
  } finally { release.resolve(undefined) }
  await ctx.subagents.waitForChildren(agent)
  expect(adapter.requests).toHaveLength(1)
  expect(ctx.agents.list()).toEqual([agent])
})

it('ends an in-flight child at the shared wall deadline and keeps its releases observable', async () => {
  const adapter = new MockAdapter(['hang'])
  const { ctx } = await host({ maxElapsedMs: 60_000 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const admitted = Promise.withResolvers<undefined>()
    ctx.on('agent/assistant-stream', ({ frame }) => { if (frame.type === 'chunk') admitted.resolve(undefined) })
    const child = await start(ctx, agent, 'slow')
    try {
      await admitted.promise
      await vi.advanceTimersByTimeAsync(60_000)
      expect(adapter.requests[0]?.signal?.aborted).toBe(true)
      const result = await child.result
      expect(result.stopReason).toBe('aborted')
      expect(result.diagnostic).toContain('SHARED_BUDGET_TIME')
      expect(ctx.sessionProjections.snapshot(agent.session).values.subagentBudget).toMatchObject({
        pendingRequests: 0, lastReason: 'SHARED_BUDGET_TIME',
      })
      await expect(start(ctx, agent, 'late')).rejects.toMatchObject({ code: 'SHARED_BUDGET_TIME' })
      expect(ctx.agents.list()).toEqual([agent])
    } finally { await child.dispose() }
  } finally { vi.useRealTimers() }
})

it('enforces the wall deadline while a local provider is still preparing a child', async () => {
  const { ctx } = await host({ maxElapsedMs: 1000 }, new MockAdapter([]))
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const entered = Promise.withResolvers<AbortSignal>()
  const ready = Promise.withResolvers<undefined>()
  ctx.subagents.registerProvider({
    name: 'slow', inheritsParentContext: false,
    capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
    async prepareContinuable({ signal }) {
      entered.resolve(signal)
      await ready.promise
      signal.throwIfAborted()
      return {}
    },
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const attempt = start(ctx, agent, 'preparing', 'slow')
  try {
    const preparation = await entered.promise
    await vi.advanceTimersByTimeAsync(1000)
    expect(preparation.aborted).toBe(true)
    ready.resolve(undefined)
    await expect(attempt).rejects.toMatchObject({ code: 'SHARED_BUDGET_TIME' })
    expect(await ctx.sessionPersistence.stat(SessionId('preparing'))).toBeUndefined()
    expect(await ctx.subagents.waitForChildren(agent)).toBe(false)
  } finally {
    ready.resolve(undefined)
    vi.useRealTimers()
    await attempt.then(child => child.dispose(), () => undefined)
  }
})

it('refuses an external execution before invoking its provider', async () => {
  const { ctx } = await host({ maxRequests: 1 }, new MockAdapter([]))
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const dispatch = vi.fn(async () => { throw new Error('unexpected external dispatch') })
  ctx.subagents.registerProvider({
    name: 'outside', inheritsParentContext: false, start: dispatch,
    capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: false },
  })
  await expect(ctx.subagents.startActivation({
    provider: 'outside', label: 'Check sample', delivery: 'parent', signal: new AbortController().signal,
    request: { parent: agent, prompt: [{ type: 'text', text: 'Check sample.' }] },
  })).rejects.toMatchObject({ code: 'SHARED_BUDGET_EXTERNAL' })
  expect(dispatch).not.toHaveBeenCalled()
  expect(await ctx.subagents.waitForChildren(agent)).toBe(false)
})

it('refuses a token-limited child whose model reports no combined context window', async () => {
  const adapter = new MockAdapter([textResponse('unexpected')])
  const { ctx } = await host({ maxTokens: 100 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  await expect(start(ctx, agent, 'unknown-window')).rejects.toMatchObject({ code: 'SHARED_BUDGET_UNBOUNDED' })
  expect(adapter.requests).toHaveLength(0)
  expect(await ctx.sessionPersistence.stat(SessionId('unknown-window'))).toBeUndefined()
})

it('recovers an unfinished persisted admission as unknown and refuses a second request', async () => {
  const adapter = new WindowAdapter(['hang'])
  const first = await host({ maxTokens: 210 }, adapter)
  const { agent } = await first.ctx.agents.create({ sessionId: SessionId('crashed'), agentOptions: options })
  const admitted = Promise.withResolvers<undefined>()
  first.ctx.on('agent/assistant-stream', ({ frame }) => { if (frame.type === 'chunk') admitted.resolve(undefined) })
  const running = ask(agent)
  await admitted.promise
  const later = new WindowAdapter([measured('extra', 10)])
  const second = await host({ maxTokens: 210 }, later)
  try {
    // The adapter was dispatched only after the admission reached JSONL. Copy exactly that durable prefix.
    const stored = await loadStoredSession(first.ctx.sessionPersistence, agent.id)
    await seedStoredSession(second.ctx.sessionPersistence, stored.meta, stored.events, stored.inheritedEventCount)
  } finally { agent.cancel({ kind: 'user' }); await running }
  const restored = await second.ctx.agents.resume({ resumeSessionId: agent.id, agentOptions: options })
  await ask(restored.agent)
  expect(later.requests).toHaveLength(0)
  const events = await durableEvents(second.ctx, restored.agent)
  expect(events.filter(event => event.type === 'subagent/budget').at(-1)?.data).toMatchObject({
    reason: 'SHARED_BUDGET_UNKNOWN_USAGE', account: { requests: 1, pendingRequests: 0, unknownRequests: 1, reservedTokens: 0 },
  })
})

it('rejects a second child before publishing it when the first child holds the remaining route window', async () => {
  const adapter = new WindowAdapter([measured('ok', 10), measured('ok', 10)])
  const { ctx } = await host({ maxTokens: 110 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const pause = Promise.withResolvers<undefined>()
  const removePause = ctx.on('agent/pre-step', async (_info, next) => { await pause.promise; return next() })
  const first = await start(ctx, agent, 'first')
  try {
    await expect(start(ctx, agent, 'denied')).rejects.toMatchObject({ code: 'SHARED_BUDGET_TOKENS' })
    expect(ctx.agents.get(SessionId('denied'))).toBeUndefined()
    expect(await ctx.sessionPersistence.stat(SessionId('denied'))).toBeUndefined()
  } finally { pause.resolve(undefined); removePause() }
  await first.result
  const nextChild = await start(ctx, agent, 'after-settlement')
  await expect(nextChild.result).resolves.toMatchObject({ stopReason: 'completed' })
  expect(adapter.requests.map(request => request.sessionId)).toEqual(['first', 'after-settlement'])
})

it('reserves one shared model concurrency slot across parent and child and releases it on cancellation', async () => {
  const adapter = new MockAdapter(['hang', textResponse('after cancellation')])
  const { ctx } = await host({ maxConcurrentRequests: 1 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const admitted = Promise.withResolvers<undefined>()
  ctx.on('agent/assistant-stream', ({ frame }) => { if (frame.type === 'chunk') admitted.resolve(undefined) })
  const active = ask(agent)
  try {
    await admitted.promise
    await expect(start(ctx, agent, 'denied')).rejects.toMatchObject({ code: 'SHARED_BUDGET_CONCURRENCY' })
    expect(ctx.agents.get(SessionId('denied'))).toBeUndefined()
  } finally { agent.cancel({ kind: 'user' }); await active }
  const child = await start(ctx, agent, 'admitted')
  await expect(child.result).resolves.toMatchObject({ stopReason: 'completed' })
  expect(adapter.requests.map(request => request.sessionId)).toEqual(['root', 'admitted'])
})

it.each(['no usage', 'no total'] as const)('exposes missing usage as unknown through the root projection (%s)', async (kind) => {
  const response = kind === 'no usage' ? textResponse('answer').filter(chunk => chunk.type !== 'usage') : textResponse('answer')
  const adapter = new WindowAdapter([response])
  const { ctx } = await host({ maxTokens: 200 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  await ask(agent)
  await ask(agent)
  expect(ctx.sessionProjections.snapshot(agent.session).values.subagentBudget).toMatchObject({
    requests: 1, knownTokens: 0, unknownRequests: 1, pendingRequests: 0, lastReason: 'SHARED_BUDGET_UNKNOWN_USAGE',
  })
  const events = await durableEvents(ctx, agent)
  expect(events.filter(event => event.type === 'subagent/budget' && event.data.action === 'settled')).toMatchObject([
    { data: { totalTokens: null } },
  ])
  expect(adapter.requests).toHaveLength(1)
})

it('charges the exact total from the Messages adapter and denies the next turn before HTTP', async () => {
  const endpoint = await mockServer([{ kind: 'sse', events: textEvents }])
  onTestFinished(() => endpoint.close())
  const adapter = messagesAdapter({ baseURL: endpoint.url })
  const { ctx } = await host({ maxRequests: 1 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('http'), agentOptions: { ...options, model: MODEL } })
  await ask(agent)
  await ask(agent)
  expect(endpoint.requests).toHaveLength(1)
  expect(endpoint.requests[0]).toMatchObject({ model: MODEL })
  expect(ctx.sessionProjections.snapshot(agent.session).values.subagentBudget).toMatchObject({
    requests: 1, knownTokens: 4, unknownRequests: 0, lastReason: 'SHARED_BUDGET_REQUESTS',
  })
})

it('refuses an auxiliary request that cannot be attributed to its live Agent', async () => {
  const adapter = new MockAdapter([textResponse('unexpected')])
  const { ctx } = await host({ maxRequests: 0 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  await expect(ctx.agents.withInitiator(agent, async () => {
    await chunks(ctx.llm.stream({ ...options, messages: [], purpose: 'compaction', sessionId: SessionId('missing') }))
  })).rejects.toMatchObject({ code: 'SHARED_BUDGET_ROOT' })
  expect(adapter.requests).toHaveLength(0)
})

it('refuses an independently cancelled auxiliary stream under a wall-time cap', async () => {
  const adapter = new MockAdapter([textResponse('unexpected')])
  const { ctx } = await host({ maxElapsedMs: 60_000 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const stream = ctx.llm.stream({ ...options, messages: [], purpose: 'session-title', sessionId: agent.id })
  await expect(chunks(stream)).rejects.toMatchObject({ code: 'SHARED_BUDGET_UNBOUNDED' })
  expect(adapter.requests).toHaveLength(0)
})

it('rolls a refused persistence checkpoint back before provider I/O and permits a retry', async () => {
  const adapter = new WindowAdapter([measured('recovered', 10)])
  const { ctx } = await host({ maxRequests: 1, maxTokens: 100 }, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  const detach = ctx.on('session/flush', () => { throw new Error('disk unavailable') })
  try { await ask(agent) } finally { detach() }
  expect(adapter.requests).toEqual([])
  expect(ctx.sessionProjections.snapshot(agent.session).values.subagentBudget).toMatchObject({
    requests: 0, pendingRequests: 0, unknownRequests: 0, reservedTokens: 0,
  })
  await ask(agent)
  expect(adapter.requests.map(request => request.sessionId)).toEqual([agent.id])
})

it.each([undefined, {}])('leaves user turns unmetered when no shared limits are configured (%j)', async (config) => {
  const adapter = new MockAdapter([textResponse('one'), textResponse('two')])
  const { ctx } = await host(config, adapter)
  const { agent } = await ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  await ask(agent)
  await ask(agent)
  expect(adapter.requests).toHaveLength(2)
  const events = await durableEvents(ctx, agent)
  expect(events.filter(event => event.type === 'subagent/budget')).toEqual([])
})

function measured(text: string, total: number) {
  return textResponse(text).map(chunk => chunk.type === 'usage'
    ? { ...chunk, usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 2, totalTokens: total } } : chunk)
}

function start(ctx: Context, parent: Agent, id: string, provider = 'spawn') {
  return ctx.subagents.startActivation({
    provider, childId: SessionId(id), label: 'Check sample', delivery: 'caller', signal: new AbortController().signal,
    request: { parent, prompt: [{ type: 'text', text: 'Check sample.' }] },
  })
}

it('reserves the whole route window before I/O, reconciles exact totals, and preserves the parent account on JSONL restart', async () => {
  const adapter = new WindowAdapter([measured('ok', 10), measured('ok', 10), measured('ok', 10)])
  const first = await host({ maxTokens: 110 }, adapter)
  const parent = await first.ctx.agents.create({ sessionId: SessionId('root'), agentOptions: options })
  await ask(parent.agent)
  const child = await start(first.ctx, parent.agent, 'child')
  await expect(child.result).resolves.toMatchObject({ stopReason: 'completed' })
  const events = await durableEvents(first.ctx, parent.agent)
  expect(events.filter(event => event.type === 'subagent/budget').at(-1)?.data).toMatchObject({
    action: 'settled', account: { requests: 2, knownTokens: 20, unknownRequests: 0, reservedTokens: 0 },
  })
  await parent.dispose()
  await first.ctx.fiber.dispose()
  const later = new WindowAdapter([measured('extra', 10)])
  const second = await host({ maxTokens: 110 }, later, first.root)
  const reopened = await second.ctx.agents.resume({ resumeSessionId: SessionId('root'), agentOptions: options })
  await ask(reopened.agent)
  expect(later.requests).toHaveLength(0)
  const resumed = await durableEvents(second.ctx, reopened.agent)
  const ended = resumed.filter(event => event.type === 'turn/end').at(-1)
  expect(ended?.data.reason).toMatchObject({ kind: 'error', error: { code: 'SHARED_BUDGET_TOKENS' } })
  expect(resumed.filter(event => event.type === 'subagent/budget').at(-1)?.data).toMatchObject({
    reason: 'SHARED_BUDGET_TOKENS', account: { requests: 2, knownTokens: 20, unknownRequests: 0, reservedTokens: 0 },
  })
})
