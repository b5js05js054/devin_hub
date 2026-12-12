import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import PtcRuntime, { type PtcRunRequest, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import { createScope } from '@deepseek-ai/dsh-scope'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { ToolStep, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

class BindingRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 5000 } }
  async run(request: PtcRunSpec) {
    const value = await request.bindings[0]!.functions.label!({})
    return { logs: [], value }
  }
}

it('pins PTC SDK declarations and nested tool definitions to the model step', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, { mode: 'ptc' })
  await ctx.plugin(BindingRuntime)
  const agent = { ctx, id: SessionId('ptc-step'), session: Session.create(SessionId('ptc-step')) } as Agent
  await ctx.plugin(Object.assign((inner: Context) => { createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
  const definition: ToolDefinition = { name: 'label', description: 'old label', parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve('before'),
  }
  ctx.tools.register(definition)
  const toolStep = ToolStep.capture(ctx.tools, agent)
  definition.description = 'new label'
  definition.execute = () => Promise.resolve('after')
  const assembly = await ctx.systemPrompt.assemble({ scope: agent, toolStep })
  expect(assembly.sections.find(section => section.name === 'tools:sdk')?.text).toContain('old label')
  expect(assembly.sections.find(section => section.name === 'tools:sdk')?.text).not.toContain('new label')
  const result = await ctx.tools.execute({ name: 'run_code', callId: ToolCallId('program'), arguments: { code: 'return await tools.label({})', description: 'Read captured step label' }, agent, toolStep, signal: new AbortController().signal })
  expect(result).toMatchObject({ isError: false, value: { logs: [], result: 'before' } })
})
