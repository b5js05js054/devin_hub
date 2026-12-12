/** Retained state loss is proposed to the owning Agent until its notice is committed. */
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import PtcRuntime, { type PtcRunRequest, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it, onTestFinished } from 'vitest'

class RetainedRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  override get retainsState(): boolean { return true }
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 5000 } }
  run() { return Promise.resolve({ logs: [] }) }
  lose(owner: object): void { this.reportStateLoss(owner) }
}

it('notifies only a known owner and retries a rejected notice until durable message admission', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  provideWorkingDirectoryFixture(ctx)
  await mountAgentLoopTestDependencies(ctx, { tools: { mode: 'ptc' } })
  await ctx.plugin(RetainedRuntime)
  const loop = await mountAgentLoopTestHarness(ctx)
  const owner = await loop.create(SessionId('state-owner'))
  const other = await loop.create(SessionId('other-owner'))
  const runtime = ctx.ptcRuntime as RetainedRuntime
  await ctx.tools.execute({ name: 'run_code', agent: owner, callId: ToolCallId('retain'),
    arguments: { code: '', description: 'Create retained environment' }, signal: new AbortController().signal })
  const preStep = (agent: Agent) => agentEvents(ctx, agent).waterfall('agent/pre-step',
    { turn: 1, step: 1, messages: [], signal: new AbortController().signal },
    () => Promise.resolve({ kind: 'enter' as const, messages: [] }))
  runtime.lose({})
  expect(await preStep(owner)).toEqual({ kind: 'enter', messages: [] })
  runtime.lose(owner)
  expect(await preStep(other)).toEqual({ kind: 'enter', messages: [] })
  const proposed = await preStep(owner)
  expect(proposed.kind).toBe('enter')
  if (proposed.kind !== 'enter') throw new Error('Expected admitted recovery notice')
  expect(proposed.messages).toHaveLength(1)
  expect(proposed.messages[0]?.content).toEqual([{ type: 'text', text: '<system-reminder>\nThis session has a fresh persistent PTC environment for `run_code`. Recreate variables and object handles before using them. Check files and completed external actions before repeating work.\n</system-reminder>' }])
  const retried = await preStep(owner)
  expect(retried.kind).toBe('enter')
  if (retried.kind !== 'enter') throw new Error('Expected retried recovery notice')
  expect(retried.messages).toHaveLength(1)
  owner.session.append('user/message', retried.messages[0]!, { surfaceOp: 'append' })
  expect(await preStep(owner)).toEqual({ kind: 'enter', messages: [] })
})
