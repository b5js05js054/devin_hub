/** Manual continuation over the Session Remote and the production Agent loop. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, Session, SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { buildForkSeed } from '@deepseek-ai/dsh-session/fork'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import type { SessionRequestId } from '../src/types.ts'
import { createSessionTestRemote } from './test-remote.ts'

const requestId = brandString<SessionRequestId>
const model = { provider: 'mock', model: 'mock' }
const unavailable = (): never => { throw new LlmError('unavailable', 'SERVER') }

async function setup(script: ConstructorParameters<typeof MockAdapter>[0], root?: string) {
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
  })
  await mountAgentLoopTestDependencies(ctx)
  if (root !== undefined) await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const harness = await mountAgentLoopTestHarness(ctx)
  const adapter = new MockAdapter(script)
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))
  const remote = createSessionTestRemote(ctx, { defaultModelSelection: () => model, cwd: '/workspace' })
  const agent = await harness.create(SessionId('manual-continuation'), model, { cwd: '/workspace' })
  const send = () => remote.prompt({ sessionId: agent.id, requestId: requestId('original'),
    content: [{ type: 'text', text: 'original task' }], mode: 'queue' })
  async function ending() {
    await agent.whenIdle()
    const event = agent.session.snapshotEvents().findLast(item => item.type === 'turn/end')
    if (event === undefined) throw new Error('missing turn ending')
    return event
  }
  const request = (id: string, continueFromSeq: SessionSeq) => ({
    sessionId: agent.id, requestId: requestId(id), content: [], mode: 'queue' as const, continueFromSeq,
  })
  return { remote, agent, adapter, ctx, send, ending, request }
}

it('accepts simultaneous ordinary sends with one request ID only once', async () => {
  const { remote, agent, adapter } = await setup([textResponse('done'), textResponse('duplicate')])
  const request = { sessionId: agent.id, requestId: requestId('duplicate'), mode: 'queue' as const,
    content: [{ type: 'text' as const, text: 'send once' }] }
  const expected = { ok: true, value: { accepted: true } }
  expect(await Promise.all([remote.prompt(request), remote.prompt(request)])).toEqual([expected, expected])
  await agent.whenIdle()
  expect(adapter.requests).toHaveLength(1)
})

it.each([
  { queued: ['B', 'C'], selected: 0, expected: ['B', 'C'] },
  { queued: ['B', 'C', 'D'], selected: 1, expected: ['C', 'B', 'D'] },
])('runs the interrupted queue selection first, preserving the rest ($selected)', async ({ queued, selected, expected }) => {
  const { remote, agent, adapter } = await setup(['hang', ...queued.map(() => textResponse('done'))])
  const prompt = (text: string) => remote.prompt({
    sessionId: agent.id, requestId: requestId(text), mode: 'queue', content: [{ type: 'text', text }],
  })
  expect(await prompt('A')).toMatchObject({ ok: true })
  await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })
  for (const text of queued) expect(await prompt(text)).toMatchObject({ ok: true })
  const row = agent.inbox.nextTurn[selected]
  if (row === undefined) throw new Error('missing queue selection')
  expect(await remote.updateQueue({
    sessionId: agent.id, itemId: row.id, action: { kind: 'steer', interrupt: true },
  })).toMatchObject({ ok: true })
  await agent.whenIdle()
  const events = agent.session.snapshotEvents()
  expect(events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user'
    ? [event.data.content] : [])).toEqual(['A', ...expected].map(text => [{ type: 'text', text }]))
  expect(events.flatMap(event => event.type === 'turn/end' ? [event.data.reason.kind] : []))
    .toEqual(['aborted', ...expected.map(() => 'completed')])
  expect(agent.inbox.hasPending).toBe(false)
})

it('resumes the selected failed turn with empty input and keeps its original context', async () => {
  const { remote, agent, adapter } = await setup([unavailable, textResponse('done')])
  const content = [{ type: 'text' as const, text: 'original task' }]
  expect(await remote.prompt({ sessionId: agent.id, requestId: requestId('original'), content, mode: 'queue' }))
    .toMatchObject({ ok: true })
  await agent.whenIdle()
  const failure = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')
  expect(failure?.data.reason).toMatchObject({ kind: 'error', error: { code: 'SERVER' } })
  if (failure === undefined) throw new Error('missing failed turn')

  const continuation = { sessionId: agent.id, requestId: requestId('retry'), content: [], mode: 'queue' as const,
    continueFromSeq: failure.seq }
  expect(await remote.prompt(continuation)).toEqual({ ok: true, value: { accepted: true } })
  await agent.whenIdle()

  expect(adapter.requests).toHaveLength(2)
  expect(adapter.requests[1]?.messages.filter(message => message.role === 'user').map(message => message.content))
    .toEqual([content, []])
  const events = agent.session.snapshotEvents()
  expect(events.flatMap(event => event.type === 'turn/end' ? [event.data.reason.kind] : [])).toEqual(['error', 'completed'])
})

it('acknowledges the same continuation while claimed and after the retry finishes', async () => {
  const { ctx, remote, agent, adapter } = await setup([unavailable, textResponse('done')])
  await remote.prompt({ sessionId: agent.id, requestId: requestId('original'),
    content: [{ type: 'text', text: 'original task' }], mode: 'queue' })
  await agent.whenIdle()
  const failure = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')
  if (failure === undefined) throw new Error('missing failed turn')

  const claimed = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  ctx.on('agent/pre-step', async ({ messages }, next) => {
    if (messages.some(message => message.source.kind === 'retry')) {
      claimed.resolve(undefined)
      await release.promise
    }
    return next()
  })
  const retry = { sessionId: agent.id, requestId: requestId('retry'), content: [], mode: 'queue' as const,
    continueFromSeq: failure.seq }
  try {
    const responses = await Promise.all([remote.prompt(retry), remote.prompt(retry)])
    expect(responses).toEqual([{ ok: true, value: { accepted: true } }, { ok: true, value: { accepted: true } }])
    await claimed.promise
    expect(agent.inbox.nextTurn).toEqual([])
    expect(await remote.prompt(retry)).toEqual({ ok: true, value: { accepted: true } })
    expect(await remote.prompt({ ...retry, requestId: requestId('competing-retry') }))
      .toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  } finally {
    release.resolve(undefined)
  }
  await agent.whenIdle()
  expect(await remote.prompt(retry)).toEqual({ ok: true, value: { accepted: true } })
  expect(adapter.requests).toHaveLength(2)
  expect(agent.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'retry'))
    .toHaveLength(1)
})

it('offers each recoverable failed retry by its own ending sequence and reads the same result from V4', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-manual-continuation-'))
  const { ctx, remote, agent, adapter, send, ending, request } = await setup([unavailable, unavailable, textResponse('done')], root)
  await send()
  const first = await ending()
  expect(await remote.projections({ sessionId: agent.id })).toMatchObject({
    ok: true, value: { kind: 'sequenced', values: { conversationContinuation: first.seq } },
  })

  const firstRetry = request('first-retry', first.seq)
  expect((await remote.prompt(firstRetry)).ok).toBe(true)
  const second = await ending()
  expect(await remote.projections({ sessionId: agent.id })).toMatchObject({
    ok: true, value: { values: { conversationContinuation: second.seq } },
  })
  expect(await remote.prompt(request('stale-retry', first.seq)))
    .toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  expect(adapter.requests).toHaveLength(2)

  await ctx.sessions.flush(agent.session)
  const readerContext = new Context()
  try {
    await readerContext.plugin(JsonlSessionPersistence, { root, compression: 'none' })
    await using handle = await readerContext.sessionPersistence.open(agent.id, 'read')
    const durable = await handle.read()
    expect(handle.header.version).toBe(SESSION_FORMAT_VERSION)
    const retryEvents = durable.events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'retry'
      ? [event.data] : [])
    expect(retryEvents).toMatchObject([{ role: 'user', content: [], source: { kind: 'retry', rpcId: firstRetry.requestId } }])
    expect(durable.events.flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted : []))
      .toContainEqual(retryEvents[0])
    const restored = Session.fromRestore(agent.id, durable.events, handle.header, handle.inheritedEventCount, durable.eventState)
    expect(restored.deriveMessages().filter(message => message.role === 'user').map(message => message.content))
      .toEqual([[{ type: 'text', text: 'original task' }], []])
    expect(ctx.sessionProjections.restore({}, durable.events, SessionLogOffset(0), handle.header, handle.inheritedEventCount)
      .snapshot.values.conversationContinuation).toBe(second.seq)
  } finally {
    await readerContext.fiber.dispose()
  }

  expect((await remote.prompt(request('fresh-retry', second.seq))).ok).toBe(true)
  await ending()
  expect(adapter.requests).toHaveLength(3)
  expect(await remote.projections({ sessionId: agent.id })).toMatchObject({
    ok: true, value: { values: { conversationContinuation: null } },
  })
})

it('admits a continuation in a fork independently of request IDs inherited from the parent', async () => {
  const { ctx, remote, agent, adapter, send, ending, request } = await setup([unavailable, textResponse('done')])
  await send()
  const { seq } = await ending()
  const { agent: fork } = await ctx.agents.create({
    sessionId: SessionId('continuation-fork'),
    seed: buildForkSeed(agent.session.snapshotEvents(), seq),
    inheritedEventCount: SessionLogOffset(seq + 1),
    meta: { cwd: '/workspace', parentSession: agent.id, isSeeded: true },
    agentOptions: model,
  })
  expect(await remote.prompt({ ...request('original', seq), sessionId: fork.id }))
    .toEqual({ ok: true, value: { accepted: true } })
  await fork.whenIdle()
  expect(adapter.requests).toHaveLength(2)
})

it('rejects malformed and stale retries before adding an inbox item', async () => {
  const { remote, agent, adapter, send, ending, request } = await setup([unavailable])
  await send()
  const { seq } = await ending()
  const retry = request('manual', seq)
  const before = agent.session.seq
  const invalid = [
    { sessionId: agent.id, requestId: requestId('unspecified'), content: [], mode: 'queue' as const },
    { ...retry, mode: 'steer' as const },
    { ...retry, content: [{ type: 'text' as const, text: '  ' }] },
    { ...retry, content: [{ type: 'image' as const, data: 'AAAA', mediaType: 'image/png' as const }] },
    { ...retry, continueFromSeq: -1 as SessionSeq },
    { ...retry, continueFromSeq: -0 as SessionSeq },
  ]
  for (const input of invalid) {
    expect(await remote.prompt(input)).toMatchObject({ ok: false, error: { code: 'gateway/bad-request' } })
  }
  expect(await remote.prompt(request('missing', SessionSeq(seq + 1))))
    .toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  expect(agent.session.seq).toBe(before)
  expect(adapter.requests).toHaveLength(1)
})

it('carries previously injected context into a valid manual continuation', async () => {
  const { remote, agent, adapter, send, ending, request } = await setup([unavailable, textResponse('done')])
  await send()
  const { seq } = await ending()
  const context = [{ type: 'text' as const, text: 'approval context' }]
  agent.inject(createUserMessage({ content: context, source: { kind: 'user-approval' } }))

  expect((await remote.prompt(request('continue', seq))).ok).toBe(true)
  await ending()
  expect(adapter.requests[1]?.messages.filter(message => message.role === 'user').map(message => message.content))
    .toEqual([[{ type: 'text', text: 'original task' }], context, []])
})

it('refuses continuation when the Agent is in maintenance or has queued or steering user input', async () => {
  const { remote, agent, adapter, send, ending, request } = await setup([unavailable])
  await send()
  const { seq } = await ending()
  const retry = request('continue', seq)
  await agent.runMaintenance(async () => {
    expect(await remote.prompt(retry)).toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  })
  for (const target of ['next-turn', 'next-step'] as const) {
    agent.inbox.append(target, createUserMessage({ content: [{ type: 'text', text: 'pending' }], source: { kind: 'user' } }))
    const before = agent.session.seq
    expect(await remote.prompt(retry)).toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
    expect(agent.session.seq).toBe(before)
    agent.inbox.clear()
  }
  expect(adapter.requests).toHaveLength(1)
})

it.each(['AUTH', 'QUOTA', 'INVALID_REQUEST'] as const)('does not offer a retry after %s', async (code) => {
  const { remote, agent, adapter, send, ending, request } = await setup([() => { throw new LlmError(code, code) }])
  await send()
  const { seq } = await ending()
  expect(await remote.projections({ sessionId: agent.id })).toMatchObject({
    ok: true, value: { values: { conversationContinuation: null } },
  })
  expect(await remote.prompt(request('denied', seq))).toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  expect(adapter.requests).toHaveLength(1)
})

it('does not offer a retry after a failure triggered by a non-user source', async () => {
  const { remote, agent, adapter, ending, request } = await setup([unavailable])
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'injected' }], source: { kind: 'user-approval' } }))
  const { seq } = await ending()
  expect(await remote.projections({ sessionId: agent.id })).toMatchObject({
    ok: true, value: { values: { conversationContinuation: null } },
  })
  expect(await remote.prompt(request('denied', seq))).toMatchObject({ ok: false, error: { code: 'session/agent-busy' } })
  expect(adapter.requests).toHaveLength(1)
})
