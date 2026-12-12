import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { bindScopeParent, createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, * as Tools from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

it('includes exact-Agent selections without bypassing inherited restrictions or surviving provider unload', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const mint = async (id: string) => {
    const agent = { id: id as SessionId } as Agent
    let scope!: Scope
    await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
    return { agent, scope }
  }
  const first = await mint('first')
  const second = await mint('second')
  bindScopeParent(second.agent, first.agent)
  expect(Tools).toHaveProperty('AgentToolRegistry')
  const registry = new Tools.AgentToolRegistry()
  const definition: ToolDefinition = { name: 'selected', description: 'selected tool', parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve('accepted'),
  }
  registry.register(definition)
  const provider = await ctx.plugin(Object.assign((inner: Context) => { inner.tools.include(registry) }, { inject: ['tools'] }))
  registry.set(first.agent, ['selected'])
  expect(ctx.tools.get('selected', first.agent)).toBe(definition)
  expect(ctx.tools.get('selected', second.agent)).toBeUndefined()
  expect(ctx.tools.isAdmitted('selected', second.agent)).toBe(true)
  registry.set(second.agent, ['selected'])
  second.scope.ctx.tools.restrict({ deny: ['selected'] })
  const result = await ctx.tools.execute({ name: 'selected', arguments: {}, signal: new AbortController().signal, agent: second.agent, callId: ToolCallId('denied') })
  expect(result.isError).toBe(true)
  await provider.dispose()
  expect(ctx.tools.get('selected', first.agent)).toBeUndefined()
})
