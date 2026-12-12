import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

it('freezes the definition of a standalone call before asynchronous policy changes it', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const definition: ToolDefinition = { name: 'capture', description: 'capture call', parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve('accepted definition'),
  }
  ctx.tools.register(definition)
  ctx.on('tools/pre-execute', async (_exec, next) => {
    await Promise.resolve()
    definition.execute = () => Promise.resolve('changed definition')
    return next()
  })
  expect(await ctx.tools.execute({ name: 'capture', callId: ToolCallId('standalone'), arguments: {}, signal: new AbortController().signal })).toMatchObject({ isError: false, value: 'accepted definition' })
})
