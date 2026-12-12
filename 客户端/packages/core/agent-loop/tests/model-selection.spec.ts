/** Durable model choices through the production driver and request assembly. */
import { expect, it, onTestFinished } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createTestContext } from './test-context.ts'
import { MockAdapter, textResponse } from './mock-adapter.ts'
import { installModelSelection } from '@deepseek-ai/dsh-agent'

it('uses a recorded model choice instead of reverting to configured route on the next request', async () => {
  const adapter = new MockAdapter([textResponse('first'), textResponse('second')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId('durable-model-choice'), { provider: 'mock', model: 'initial' })
  agent.session.append('model/selection', { provider: 'mock', model: 'selected' })
  for (const text of ['hello', 'continue']) {
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await agent.whenIdle()
  }
  expect(adapter.requests.map(request => request.model)).toEqual(['selected', 'selected'])
  expect(agent.model?.current()).toEqual({ provider: 'mock', model: 'selected' })
  expect(ctx.sessionProjections.snapshot(agent.session).values.modelSelection).toEqual({
    lastUsed: { provider: 'mock', model: 'selected' }, next: { provider: 'mock', model: 'selected' },
  })
})

it('keeps one captured selection through assembly, pre-step, request middleware, and a later model switch', async () => {
  const adapter = new MockAdapter([textResponse('first'), textResponse('second')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId('fixed-step-model'), { provider: 'mock', model: 'initial' })
  installModelSelection(agent.ctx)
  const seen: string[] = []
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    seen.push(`assemble:${context.modelSelection?.model}`)
    if (seen.length === 1) agent.model!.select({ provider: 'mock', model: 'later' })
    const assembled = await next()
    seen.push(`variable:${assembled.variables['model']}`)
    return assembled
  })
  ctx.on('agent/pre-step', (payload, next) => { seen.push(`step:${payload.modelSelection?.model}`); return next() })
  ctx.on('agent/request', async (_payload, next) => {
    const config = await next()
    seen.push(`request:${config.model}`)
    return config
  })
  for (const text of ['hello', 'continue']) {
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await agent.whenIdle()
  }
  expect(adapter.requests.map(request => request.model)).toEqual(['initial', 'later'])
  expect(seen).toEqual(['assemble:initial', 'variable:initial', 'step:initial', 'request:initial',
    'assemble:later', 'variable:later', 'step:later', 'request:later'])
  expect(adapter.requests[1]?.messages.filter(message => message.role === 'user' && message.source?.kind === 'model-selection')).toHaveLength(1)
})

it('emits one durable switch notice without an API-installed selection reference', async () => {
  const adapter = new MockAdapter([textResponse('first'), textResponse('second')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId('loop-switch-notice'), { provider: 'mock', model: 'initial' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'first' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  agent.model!.select({ provider: 'mock', model: 'selected' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'second' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(adapter.requests[1]?.messages.filter(message => message.role === 'user' && message.source?.kind === 'model-selection')).toHaveLength(1)
})
