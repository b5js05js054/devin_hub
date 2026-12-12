import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, * as Tools from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

it('selects a scoped root, preserves registered facade tools, and does not fall through an unloaded root', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const agent = { id: 'root-owner' as SessionId } as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
  const label = (name: string): ToolDefinition => ({ name, description: name, parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve(name),
  })
  ctx.tools.register(label('legacy'))
  expect(Tools).toHaveProperty('NativeToolRegistry')
  const root = new Tools.NativeToolRegistry()
  root.register(label('root_only'))
  const remove = scope.ctx.tools.setRoot(root)
  expect(ctx.tools.getAll(agent).map(value => value.name)).toEqual(['root_only', 'legacy'])
  expect(ctx.tools.schemas(agent).map(value => value.name)).toContain('legacy')
  expect(ctx.tools.get('legacy', agent)?.name).toBe('legacy')
  const step = Tools.ToolStep.capture(ctx.tools, agent)
  expect((await ctx.systemPrompt.assemble({ scope: agent, toolStep: step })).tools.map(value => value.name)).toEqual(['legacy', 'root_only'])
  remove()
  const result = await ctx.tools.execute({ agent, signal: new AbortController().signal, toolStep: step, name: 'legacy', arguments: {}, callId: ToolCallId('unloaded') })
  expect(result.isError).toBe(true)
  expect(result.error?.info?.code).toBe('TOOL_REGISTRY_UNAVAILABLE')
  scope.ctx.tools.setRoot(new Tools.NativeToolRegistry())
  expect(ctx.tools.getAll(agent).map(value => value.name)).toEqual(['legacy'])
})
