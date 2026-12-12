/** Failed preparation preserves inbox targets without replaying an automatic turn. */
import { expect, it, onTestFinished } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createTestContext } from './test-context.ts'
import { MockAdapter, textResponse } from './mock-adapter.ts'

const message = (text: string) => createUserMessage({ content: [{ type: 'text' as const, text }], source: { kind: 'user' as const } })

it.each(['assembly', 'pre-step', 'request'] as const)('returns an unadmitted %s claim to its original queues and waits for a new wake', async (failurePoint) => {
  const adapter = new MockAdapter([textResponse('one'), textResponse('two'), textResponse('three')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId(`claim-${failurePoint}`), { provider: 'mock', model: 'model' })
  const nextStep = [message('steer one'), message('steer two')]
  const nextTurn = [message('first turn'), message('second turn')]
  const laterStep = message('later steer')
  const laterTurn = message('later turn')
  agent.inbox.splice('next-step', 0, 0, nextStep)
  agent.inbox.splice('next-turn', 0, 0, nextTurn)
  const fail = () => {
    agent.inject(laterStep)
    agent.send(laterTurn, 'next-turn', false)
    throw new Error('prepare failed')
  }
  const stop = failurePoint === 'assembly'
    ? ctx.on('system-prompt/assemble', fail)
    : failurePoint === 'pre-step' ? ctx.on('agent/pre-step', fail) : ctx.on('agent/request', fail)
  agent.steer(message('wake'))
  await agent.whenIdle()
  expect(agent.inbox.nextStep.map(value => value.id).slice(0, 2)).toEqual(nextStep.map(value => value.id))
  expect(agent.inbox.nextStep.at(-1)?.id).toBe(laterStep.id)
  expect(agent.inbox.nextTurn.map(value => value.id)).toEqual([...nextTurn, laterTurn].map(value => value.id))
  expect(adapter.requests).toHaveLength(0)
  expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
  stop()
  agent.steer(message('explicit retry'))
  await agent.whenIdle()
  expect(adapter.requests).toHaveLength(3)
  expect(adapter.requests[0]?.messages.filter(value => value.role === 'user').map(value => value.id)).toContain(nextTurn[0]!.id)
  expect(agent.inbox.nextStep).toEqual([])
  expect(agent.inbox.nextTurn).toEqual([])
})

it('does not restore an original input after its rewritten batch was admitted and streaming failed', async () => {
  const adapter = new MockAdapter([() => { throw new Error('provider failed') }])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId('rewritten-claim'), { provider: 'mock', model: 'model' })
  const original = message('original')
  const rewritten = message('rewritten')
  ctx.on('agent/pre-step', async (_payload, next) => ({ ...await next(), kind: 'enter', messages: [rewritten] }))
  agent.followup(original)
  await agent.whenIdle()
  expect(adapter.requests).toHaveLength(1)
  expect(adapter.requests[0]?.messages.some(value => value.id === rewritten.id)).toBe(true)
  expect(agent.inbox.nextTurn).toEqual([])
  expect(agent.inbox.nextStep).toEqual([])
})
