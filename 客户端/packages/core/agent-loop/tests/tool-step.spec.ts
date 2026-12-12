/** One model step freezes declarations and callback identity before asynchronous assembly. */
import { expect, it, onTestFinished } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import { createTestContext } from './test-context.ts'
import { MockAdapter, textResponse, toolCallResponse } from './mock-adapter.ts'

it('pins declared schema and callbacks while rejecting a replacement registered during pre-step', async () => {
  const adapter = new MockAdapter([toolCallResponse('frozen-call', 'sample', {}), textResponse('done')])
  const ctx = await createTestContext(adapter)
  onTestFinished(() => ctx.fiber.dispose())
  const agent = await ctx.agentLoop.create(SessionId('fixed-tool-step'), { provider: 'mock', model: 'model' })
  const executed: string[] = []
  let remove = ctx.tools.register(defineContentToolFixture({
    name: 'sample', description: 'original declaration', parameters: {},
    execute: async () => { executed.push('original'); return [{ type: 'text', text: 'old' }] },
  }))
  let replaced = false
  ctx.on('agent/pre-step', (_payload, next) => {
    if (!replaced) {
      replaced = true
      remove()
      remove = ctx.tools.register(defineContentToolFixture({
        name: 'sample', description: 'replacement declaration', parameters: {},
        execute: async () => { executed.push('replacement'); return [{ type: 'text', text: 'new' }] },
      }))
    }
    return next()
  })
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'run' }] }))
  await agent.whenIdle()
  expect(adapter.requests[0]?.tools?.find(tool => tool.name === 'sample')?.description).toBe('original declaration')
  expect(executed).toEqual([])
  expect(agent.session.snapshotEvents().find(event => event.type === 'tool/result')?.data.message.isError).toBe(true)
  expect(adapter.requests[1]?.tools?.find(tool => tool.name === 'sample')?.description).toBe('replacement declaration')
})
