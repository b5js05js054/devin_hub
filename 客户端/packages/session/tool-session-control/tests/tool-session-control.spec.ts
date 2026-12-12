/** Tool execution against real Agents; routing waits are controlled to exercise cancellation. */
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as plugin from '../src/index.ts'

class ReplyAdapter extends LlmAdapter {
  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    request.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'received' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
type AgentResult = Awaited<ReturnType<Context['sessionController']['resolveAgent']>>
async function setup() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new ReplyAdapter()))
  const model = { provider: 'fixture', model: 'reply' }
  const caller = await loop.create(SessionId('sender'), model, { cwd: '/sender' })
  const target = await loop.create(SessionId('recipient'), model, { cwd: '/elsewhere' })
  const archived: SessionId[] = []
  const resolveAgent = vi.fn(async (id: SessionId): Promise<AgentResult> => {
    const agent = ctx.agents.get(id)
    return agent === undefined
      ? { error: new RemoteError('session/not-found', 'session not found', { sessionId: id }) }
      : { agent }
  })
  ctx.provide('sessionController', { resolveAgent } as never)
  ctx.provide('workspaceRegistry', { archivedSessionIds: archived } as never)
  const fiber = await ctx.plugin(plugin)
  let seq = 0
  const call = (args: unknown, agent: Agent | undefined = caller, signal = new AbortController().signal) => ctx.tools.execute({
    name: 'session_send_message', callId: ToolCallId(`send-${++seq}`), arguments: args, signal,
    ...(agent === undefined ? {} : { agent }),
  })
  return { ctx, caller, target, archived, resolveAgent, fiber, call }
}
function messages(agent: Agent) {
  return agent.session.snapshotEvents().flatMap(event => event.type === 'user/message'
    && event.data.source.kind === 'agent-message' ? [event.data] : [])
}
it('delivers unchanged text to another directory with runtime sender attribution and an acceptance receipt', async () => {
  const { caller, target, call } = await setup()
  const result = await call({ session_id: target.id, message: '  Please review.\nKeep context.  ', sender: 'forged' })
  expect(result.isError).toBe(false)
  await target.whenIdle()
  const [message] = messages(target)
  expect(message).toMatchObject({
    source: { kind: 'agent-message', form: 'relay', senderSessionId: caller.id },
    content: [{ type: 'text', text: 'Session sender sent a message: ' }, { type: 'text', text: '  Please review.\nKeep context.  ' }],
  })
  expect(result).toMatchObject({ value: { message_id: message?.id }, content: [{ type: 'text', text: JSON.stringify({ message_id: message?.id }) }] })
  expect(messages(caller)).toEqual([])
})
it('removes its schema and executor registration when the plugin unloads', async () => {
  const { ctx, call, target, fiber } = await setup()
  await fiber.dispose()
  expect(ctx.tools.schemas().some(schema => schema.name === 'session_send_message')).toBe(false)
  expect(await call({ session_id: target.id, message: 'after unload' })).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
  expect(messages(target)).toEqual([])
})
it('enforces an executor guard without activating or delivering', async () => {
  const { ctx, call, target, resolveAgent } = await setup()
  ctx.tools.guard(exec => exec.name === 'session_send_message' ? 'bridge permission denied' : undefined)
  expect(await call({ session_id: target.id, message: 'denied' })).toMatchObject({ isError: true, error: { message: 'bridge permission denied' } })
  expect(resolveAgent).not.toHaveBeenCalled()
  expect(messages(target)).toEqual([])
})
it('acknowledges inbox acceptance while the recipient has not completed its turn', async () => {
  const { ctx, call, target } = await setup()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  ctx.on('agent/pre-step', async (payload, next) => {
    if (payload.agent.id === target.id) { entered.resolve(undefined); await release.promise }
    return next()
  })
  try {
    expect(await call({ session_id: target.id, message: 'accept first' })).toMatchObject({ isError: false })
    await entered.promise
    expect(target.session.snapshotEvents().some(event => event.type === 'turn/end')).toBe(false)
  } finally { release.resolve(undefined) }
  await target.whenIdle()
  expect(messages(target)).toHaveLength(1)
})
it('delivers steering to a running recipient at its next input boundary', async () => {
  const { ctx, call, target } = await setup()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  let first = true
  ctx.on('agent/request', async (payload, next) => {
    if (payload.agent.id === target.id && first) { first = false; entered.resolve(undefined); await release.promise }
    return next()
  })
  target.steer(createUserMessage({ content: [{ type: 'text', text: 'original' }], source: { kind: 'user' } }))
  await entered.promise
  try {
    expect(await call({ session_id: target.id, message: 'next boundary' })).toMatchObject({ isError: false })
    expect(target.inbox.nextStep.some(message => message.source.kind === 'agent-message')).toBe(true)
    expect(messages(target)).toEqual([])
  } finally { release.resolve(undefined) }
  await target.whenIdle()
  expect(messages(target)).toHaveLength(1)
})
it('requires a calling Agent before activation', async () => {
  const { ctx, target, resolveAgent } = await setup()
  expect(await ctx.tools.execute({ name: 'session_send_message', callId: ToolCallId('agentless'), arguments: { session_id: target.id, message: 'hello' },
    signal: new AbortController().signal })).toMatchObject({ isError: true, error: { info: { code: 'TOOL_CONTEXT_UNAVAILABLE' } } })
  expect(resolveAgent).not.toHaveBeenCalled()
})

it.each(['', ' ', '\t\n'])('rejects blank text before activation (%j)', async (message) => {
  const { call, resolveAgent, target } = await setup()
  expect(await call({ session_id: target.id, message })).toMatchObject({ isError: true, error: { info: { code: 'INVALID_ARGS' } } })
  expect(resolveAgent).not.toHaveBeenCalled()
  await target.whenIdle()
  expect(messages(target)).toEqual([])
})
it('rejects self and archived targets before activation', async () => {
  const { call, caller, target, archived, resolveAgent } = await setup()
  expect(await call({ session_id: caller.id, message: 'self' })).toMatchObject({ isError: true, error: { info: { code: 'SESSION_MESSAGE_SELF' } } })
  archived.push(target.id)
  expect(await call({ session_id: target.id, message: 'archived' })).toMatchObject({ isError: true, error: { info: { code: 'SESSION_MESSAGE_ARCHIVED' } } })
  expect(resolveAgent).not.toHaveBeenCalled()
})
it('maps subagent ownership rejection without delivering and preserves other controller failures', async () => {
  const { call, target, resolveAgent } = await setup()
  resolveAgent.mockResolvedValueOnce({ error: new RemoteError('session/agent-busy', 'subagent-owned', { reason: 'subagent routing' }) })
  expect(await call({ session_id: target.id, message: 'child' })).toMatchObject({ isError: true, error: { info: { code: 'SESSION_MESSAGE_SUBAGENT_OWNED' } } })
  expect(await call({ session_id: 'missing', message: 'unknown' })).toMatchObject({ isError: true, error: { message: 'session not found' } })
  expect(messages(target)).toEqual([])
})
it('rechecks archive state after a pending restoration before delivering', async () => {
  const { call, target, archived, resolveAgent } = await setup()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<AgentResult>()
  resolveAgent.mockImplementationOnce(() => { entered.resolve(undefined); return release.promise })
  const result = call({ session_id: target.id, message: 'late archive' })
  await entered.promise
  archived.push(target.id)
  release.resolve({ agent: target })
  expect(await result).toMatchObject({ isError: true, error: { info: { code: 'SESSION_MESSAGE_ARCHIVED' } } })
  await target.whenIdle()
  expect(messages(target)).toEqual([])
})
it('settles cancellation while restoration is pending and never delivers after it resolves', async () => {
  const { call, caller, target, resolveAgent } = await setup()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<AgentResult>()
  resolveAgent.mockImplementationOnce(() => { entered.resolve(undefined); return release.promise })
  const abort = new AbortController()
  const result = call({ session_id: target.id, message: 'cancelled' }, caller, abort.signal)
  await entered.promise
  abort.abort(new Error('stop waiting'))
  try {
    expect(await result).toMatchObject({ isError: true, error: { message: 'stop waiting' } })
  } finally {
    release.resolve({ agent: target })
  }
  await release.promise
  await target.whenIdle()
  expect(messages(target)).toEqual([])
})
