/** Core driver and Session API share one durable selection owner. */
import { expect, it, onTestFinished } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createTestContext } from '../../../core/agent-loop/tests/test-context.ts'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { createSessionTestRemote } from './test-remote.ts'

it('composes the API with core projections and persists each model choice exactly once', async () => {
  const adapter = new class extends MockAdapter {
    override listModels(provider: string) {
      return Promise.resolve(['first-choice', 'second-choice'].map(id => ({ provider, id, name: id })))
    }
  }([textResponse('one'), textResponse('two')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const remote = createSessionTestRemote(ctx, { defaultModelSelection: () => ({ provider: 'mock', model: 'initial' }), cwd: process.cwd() })
  const agent = await ctx.agentLoop.create(SessionId('api-core-model'), { provider: 'mock', model: 'initial' })
  for (const model of ['first-choice', 'second-choice']) {
    const result = await remote.selectModel({ sessionId: agent.id, provider: 'mock', model })
    if (!result.ok) throw result.error
    expect(result.value.selected).toMatchObject({ provider: 'mock', model })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: model }], source: { kind: 'user' } }))
    await agent.whenIdle()
  }
  expect(adapter.requests.map(request => request.model)).toEqual(['first-choice', 'second-choice'])
  expect(agent.session.snapshotEvents().filter(event => event.type === 'model/selection')).toHaveLength(2)
  expect(adapter.requests[1]?.messages.filter(message => message.role === 'user' && message.source?.kind === 'model-selection')).toHaveLength(1)
})
