import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { ToolStep, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

it('validates policy-replaced output against the step output declaration rather than a live mutation', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const agent = {} as Agent
  const definition: ToolDefinition = { name: 'output', description: 'value output', parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve('body'),
  }
  ctx.tools.register(definition)
  const toolStep = ToolStep.capture(ctx.tools, agent)
  ctx.on('tools/post-execute', () => {
    definition.output.render = () => [{ type: 'text', text: 'live renderer' }]
    return Promise.resolve({ kind: 'accept', value: 'approved' })
  })
  const result = await ctx.tools.execute({ agent, toolStep, callId: ToolCallId('policy-output'), signal: new AbortController().signal, name: 'output', arguments: {} })
  expect(result).toMatchObject({ isError: false, value: 'approved', content: [{ type: 'text', text: 'approved' }] })
})
