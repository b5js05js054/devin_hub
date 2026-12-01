/** A bare child command reaches its authorized Agent and records its outcome on that Session. */
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import TypertGatewayService from '@deepseek-ai/dsh-api-gateway'
import * as CompactCommand from '@deepseek-ai/dsh-command-compact'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { CommandExecution } from '@deepseek-ai/dsh-commands/types'
import BasicCompactionEngine from '@deepseek-ai/dsh-compaction-basic'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SubagentRuntime, { SUBAGENT_DESCRIPTOR_VERSION } from '@deepseek-ai/dsh-subagent'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { type PeerId, type PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountLocalActivations, startPreparedActivation } from '../../../subagent/subagent/tests/local-activation.ts'
import { TestSessionQuery } from '../../../subagent/subagent/tests/test-session-query.ts'
import { createSessionTestController } from './test-remote.ts'

async function harness(adapter: MockAdapter) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(TypertRegistry)
  await mountLocalActivations(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(TokenMeter)
  await ctx.plugin(BasicCompactionEngine, { auto: false })
  await ctx.plugin(CommandRuntime)
  const command = await ctx.plugin(CompactCommand)
  ctx.llm.registerAdapter(['mock'], adapter)
  createSessionTestController(ctx, { cwd: process.cwd(), defaultModelSelection: () => ({ provider: 'mock', model: 'mock' }) })
  await ctx.plugin(TypertGatewayService)
  const signal = new AbortController().signal
  const owner: PeerScope = { id: 'compact-test' as PeerId, ctx, principal: { kind: 'owner' }, interactions: 'answer', signal, dispose: async () => {} }
  const parent = await ctx.agentLoop.create(SessionId('parent'), { provider: 'mock', model: 'mock' })
  const received: { sessionId: SessionId; event: SessionEvent }[] = []
  ctx.on('session/event', (session, event) => { received.push({ sessionId: session.id, event }) }, { global: true })
  const child = await startPreparedActivation({ parent, signal, prompt: [{ type: 'text', text: 'Review the document.' }] })
  const address = { parentSessionId: parent.id, childSessionId: child.childId }
  const call = (method: string, args: Record<string, unknown>, peer = owner, namespace = 'session') =>
    ctx.typertGateway.invoke({ namespace, method, args, peer })
  return { ctx, parent, child, owner, command, address, received, call }
}

it('restores a settled child, compacts its history and displays its checkpoint without submitting a chat turn', async () => {
  const chat = new MockAdapter([textResponse('Review finished.'), textResponse('Review complete.')])
  const b = await harness(chat)
  await b.child.result
  expect(b.ctx.agents.get(b.child.childId)).toBeUndefined()
  b.received.length = 0
  expect(chat.requests).toHaveLength(1)
  const execution = await b.call('compactSubagent', b.address) as CommandExecution
  expect(execution.result.kind).toBe('success')
  expect(execution.result.text).toContain('Compacted')
  expect(execution.result).toHaveProperty('sourceEventSeq', expect.any(Number))
  await b.ctx.subagents.waitForChildren(b.parent)
  expect(chat.requests).toHaveLength(2)
  const instruction = chat.requests[1]?.messages.at(-1)
  expect(instruction?.role).toBe('user')
  const block = instruction?.content[0]
  expect(block?.type === 'text' ? block.text : undefined).toContain('compaction engine')
  expect(chat.requests[1]?.messages).not.toContainEqual(expect.objectContaining({ content: [{ type: 'text', text: '/compact' }] }))
  const events = b.received.filter(item => item.sessionId === b.child.childId).map(item => item.event)
  expect(events.find(event => event.type === 'command/run')?.data).toMatchObject({ commandId: execution.commandId, name: 'compact' })
  expect(events).toContainEqual(expect.objectContaining({ type: 'command/done', data: { commandId: execution.commandId, ...execution.result } }))
  expect(events.filter(event => event.type === 'turn/start' || event.type === 'agent/inbox/spliced')).toEqual([])
  expect(events.flatMap(event => event.type === 'user/message' ? [event.data.source] : [])).toEqual([
    expect.objectContaining({ kind: 'compact-checkpoint', sourceCommandId: execution.commandId }),
  ])
  expect(b.received.filter(item => item.sessionId === b.parent.id && ['command/run', 'compaction/start', 'agent/inbox/spliced'].includes(item.event.type))).toEqual([])
  using restored = await b.ctx.sessionQuery.observeSession(b.child.childId)
  expect(restored.events).toContainEqual(expect.objectContaining({ type: 'command/done', data: { commandId: execution.commandId, ...execution.result } }))
})

it('returns the registered busy result on a running child and keeps ordinary prompts on the original queue', async () => {
  const chat = new MockAdapter(['hang'])
  const b = await harness(chat)
  try {
    await vi.waitFor(() => { expect(chat.requests).toHaveLength(1) })
    b.received.length = 0
    await expect(b.call('execute', { agentId: b.child.childId, line: '/compact', submittedAttachments: [] }, b.owner, 'commands'))
      .rejects.toMatchObject({ code: 'session/agent-busy' })
    const execution = await b.call('compactSubagent', b.address) as CommandExecution
    expect(execution.result.kind).toBe('error')
    expect(execution.result.text).toContain('not idle')
    expect(b.received.filter(item => item.sessionId === b.child.childId).map(item => item.event.type)).toEqual(['command/run', 'command/done'])
    const ordinary = await b.call('prompt', { request: {
      ...b.address, requestId: 'ordinary', mode: 'continuable', delivery: 'queue', content: [{ type: 'text', text: '/compact later' }],
    } }, b.owner, 'subagents')
    expect(ordinary).toHaveProperty('messageId', expect.any(String))
    expect(b.child.localAgent.inbox.nextTurn.map(message => message.content)).toEqual([[{ type: 'text', text: '/compact later' }]])
    expect(chat.requests).toHaveLength(1)
  } finally {
    await b.child.dispose()
  }
})

it('admits ordinary input during cold compaction and reports its eventual child result to the parent', async () => {
  const chat = new MockAdapter([textResponse('Initial response.'), textResponse('Review complete.'), textResponse('Follow-up complete.')])
  const b = await harness(chat)
  await b.child.result
  const release = Promise.withResolvers<undefined>()
  const summarizing = Promise.withResolvers<undefined>()
  const stream = chat.stream.bind(chat)
  vi.spyOn(chat, 'stream').mockImplementationOnce(async function* (options) {
    summarizing.resolve(undefined)
    await release.promise
    yield* stream(options)
  })
  // Keep the parent from starting an unrelated model request after its settlement notice.
  b.ctx.on('agent/pre-step', ({ agent }, next) => agent === b.parent ? Promise.resolve({ kind: 'reject' }) : next())
  b.received.length = 0
  const first = b.call('compactSubagent', b.address)
  try {
    await Promise.race([summarizing.promise, first.then(() => { throw new Error('compaction settled before summarization') })])
    const second = await b.call('compactSubagent', b.address) as CommandExecution
    expect(second.result.kind).toBe('error')
    expect(second.result.text).toContain('not idle')
    await b.call('prompt', { request: {
      ...b.address, mode: 'continuable', requestId: 'during-compaction', delivery: 'queue',
      content: [{ type: 'text', text: 'Review the appendix.' }],
    } }, b.owner, 'subagents')
  } finally {
    release.resolve(undefined)
    await first
  }
  await b.ctx.subagents.waitForChildren(b.parent)
  const reports = b.received.flatMap(({ sessionId, event }) => sessionId === b.parent.id && event.type === 'agent/inbox/spliced'
    ? event.data.inserted.filter(message => message.source.kind === 'subagent-settled') : [])
  expect(reports).toHaveLength(1)
  expect(reports[0]?.content).toContainEqual({ type: 'text', text: 'Follow-up complete.' })
})

it('rejects foreign parents, missing parents and non-owners, and rejects unrelated commands before dispatch', async () => {
  const b = await harness(new MockAdapter([textResponse('Done.')]))
  await b.child.result
  const foreign = await b.ctx.agentLoop.create(SessionId('another-parent'), { provider: 'mock', model: 'mock' })
  b.received.length = 0
  await expect(b.call('compactSubagent', { ...b.address, parentSessionId: foreign.id })).rejects.toMatchObject({ code: 'subagent/unauthorized' })
  await expect(b.call('compactSubagent', { ...b.address, parentSessionId: 'missing' })).rejects.toMatchObject({ code: 'subagent/parent-unavailable' })
  await expect(b.call('compactSubagent', { ...b.address, line: '/permission' })).rejects.toMatchObject({ code: 'gateway/arguments-invalid' })
  const guest = { ...b.owner, principal: { kind: 'test-guest' as const, guest: 'compact' } }
  b.ctx.remoteAccess.registerPolicy('test-guest', { bindings: () => [{ role: { name: 'test', resource: 'global', actions: ['session/compactSubagent'] }, resource: { kind: 'global' } }] })
  await expect(b.call('compactSubagent', b.address, guest)).rejects.toMatchObject({
    code: 'remote-access/denied', details: { action: 'session/compactSubagent', reason: 'owner-required' },
  })
  expect(b.ctx.agents.get(b.child.childId)).toBeUndefined()
  expect(b.received).toEqual([])

  for (const mode of ['unknown', 'one-shot'] as const) {
    const session = b.ctx.sessions.create(SessionId(mode), { meta: { parentSession: b.parent.id, origin: 'subagent' } })
    if (mode === 'one-shot') {
      session.append('subagent/descriptor', { mode, version: SUBAGENT_DESCRIPTOR_VERSION, provider: 'test' })
    }
    await expect(b.call('compactSubagent', { ...b.address, childSessionId: session.id })).rejects.toMatchObject({ code: 'subagent/not-resumable' })
    expect(b.ctx.agents.get(session.id)).toBeUndefined()
  }

  await b.command.dispose()
  const shadow = vi.fn(() => ({ kind: 'success' as const }))
  b.ctx.commands.register({ name: 'compact', description: 'Unrelated command', handler: shadow })
  await expect(b.call('compactSubagent', b.address)).resolves.toBeUndefined()
  await b.ctx.subagents.waitForChildren(b.parent)
  expect(shadow).not.toHaveBeenCalled()
  expect(b.received.filter(item => ['command/run', 'agent/inbox/spliced'].includes(item.event.type))).toEqual([])
})
