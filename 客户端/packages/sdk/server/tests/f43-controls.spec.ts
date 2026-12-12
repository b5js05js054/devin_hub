import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import UserQuestions from '@deepseek-ai/dsh-user-questions'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { HarnessSdkJsonRpcServer } from '../src/server.ts'

const questions = [{ id: 'format', question: 'Which format?', options: [{ label: 'CSV' }] }]
const answer = { answers: [{ id: 'format', selected: ['CSV'] }] }

async function fixture(result: unknown = answer, enabled = true) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(UserQuestions)
  ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ready')]))
  const requests: { method: string; params: object }[] = []
  const questionStarted = Promise.withResolvers<undefined>()
  const notifications: { method: string; params?: object }[] = []
  const server = new HarnessSdkJsonRpcServer(ctx, {
    request: async (method, params, signal?: AbortSignal) => {
      requests.push({ method, params })
      questionStarted.resolve(undefined)
      if (result !== 'pending') return result
      if (signal === undefined) throw new Error('Pending SDK questions require cancellation')
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)))
        }, { once: true })
      })
    },
    notify: (method, params) => { notifications.push({ method, params }) },
  })
  onTestFinished(async () => { try { await server.shutdown() } finally { await ctx.fiber.dispose() } })
  await server.initialize({ cwd: process.cwd(), provider: 'mock', model: 'mock', capabilities: { userQuestions: enabled } })
  await server.prompt({ sessionId: 'main', contentBlocks: [{ type: 'text', text: 'start' }] })
  await server.wait({ sessionId: 'main' })
  return { ctx, server, agent: ctx.agents.get(SessionId('main'))!, requests, notifications, questionStarted: questionStarted.promise }
}

it('forwards native SDK-owned questions with original ids and options', async () => {
  const f = await fixture()
  expect(await f.ctx.userQuestions.ask({ agent: f.agent, questions })).toEqual(answer)
  expect(f.requests).toMatchObject([{ method: 'user-question/ask', params: { sessionId: 'main', questions } }])
})

it.each([{ answers: [] }, { cancelled: false }, { answers: [{ id: 'wrong', selected: [] }] }])('rejects invalid host answers without approval: %j', async (value) => {
  const f = await fixture(value)
  await expect(f.ctx.userQuestions.ask({ agent: f.agent, questions })).rejects.toMatchObject({ code: 'BAD_ANSWER' })
})

it('maps explicit host dismissal to ASK_CANCELLED', async () => {
  const f = await fixture({ cancelled: true })
  await expect(f.ctx.userQuestions.ask({ agent: f.agent, questions })).rejects.toMatchObject({ code: 'ASK_CANCELLED' })
})

it('retains composed answerers when the host has no callback capability', async () => {
  const f = await fixture(answer, false)
  f.ctx.on('user-questions/request', async () => answer)
  expect(await f.ctx.userQuestions.ask({ agent: f.agent, questions })).toEqual(answer)
  expect(f.requests).toHaveLength(0)
})

it('rejects permission overrides when the profile has no permission service', async () => {
  const f = await fixture()
  await expect(f.server.handleRequest('session/resume', { sessionId: 'saved', permissionMode: 'workspace-write' }))
    .rejects.toThrow('permission-presets')
})

it.each(['runtime', 'shutdown'] as const)('cancels the host question on %s without an approval result', async (cause) => {
  const f = await fixture('pending')
  const controller = new AbortController()
  const result = f.ctx.userQuestions.ask({ agent: f.agent, signal: controller.signal, questions }).then(
    value => ({ kind: 'answer', value }), (error: unknown) => ({ kind: 'error', error }),
  )
  await f.questionStarted
  if (cause === 'runtime') controller.abort(new Error('The tool call ended'))
  else await f.server.shutdown()
  expect(await result).toMatchObject({ kind: 'error', error: { code: 'ASK_ABORTED' } })
  const cancellations = f.notifications.filter(n => n.method === 'user-question.cancelled')
  expect(cancellations).toHaveLength(1)
  expect(cancellations[0]?.params).toMatchObject({ sessionId: 'main' })
  const params = cancellations[0]?.params
  expect(params && 'requestId' in params ? typeof params.requestId : undefined).toBe('string')
})
