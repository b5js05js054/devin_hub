import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, * as Tools from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { describe, expect, it, onTestFinished } from 'vitest'

const signal = new AbortController().signal

async function setup() {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  const agent = { id: 'frozen-step' as SessionId } as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
  return { ctx, agent, scope }
}

function label(name: string, value = name): ToolDefinition {
  return {
    name, description: `original ${name}`, parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, result) => [{ type: 'text', text: `original:${String(result)}` }] },
    execute: () => Promise.resolve(value),
  }
}

describe('model-step tool declarations', () => {
  it('uses the step definitions for assembly, classification, execution, and rendering despite live mutation', async () => {
    const { ctx, agent } = await setup()
    const definition = { ...label('label', 'before'), isConcurrencySafe: () => true }
    ctx.tools.register(definition)
    expect(Tools).toHaveProperty('ToolStep')
    const toolStep = Tools.ToolStep.capture(ctx.tools, agent)
    definition.description = 'mutated label'
    definition.parameters = { type: 'object', required: ['later'] }
    definition.isConcurrencySafe = () => false
    ctx.on('tools/pre-execute', (_exec, next) => {
      definition.execute = () => Promise.resolve('after')
      definition.output.render = () => [{ type: 'text', text: 'mutated renderer' }]
      return next()
    })
    const input = { agent, toolStep, signal, callId: ToolCallId('frozen'), name: 'label', arguments: {} }
    const assembly = await ctx.systemPrompt.assemble({ scope: agent, toolStep })
    expect(assembly.tools).toEqual([{ name: 'label', description: 'original label', parameters: { type: 'object', properties: {} } }])
    expect(ctx.tools.executionMode(input)).toEqual({ kind: 'parallel' })
    expect(await ctx.tools.execute(input)).toMatchObject({ isError: false, value: 'before', content: [{ type: 'text', text: 'original:before' }] })
  })
  it('rejects replaced, withdrawn, restricted, or foreign-Agent declarations while the next step sees changes', async () => {
    const { ctx, agent, scope } = await setup()
    const available = new WeakSet<object>([agent])
    const remove = ctx.tools.register(label('selected', 'old'), { available: viewer => viewer !== undefined && available.has(viewer) })
    const toolStep = Tools.ToolStep.capture(ctx.tools, agent)
    const call = () => ctx.tools.execute({ agent, toolStep, signal, callId: ToolCallId('admission'), name: 'selected', arguments: {} })
    available.delete(agent)
    expect((await call()).isError).toBe(true)
    available.add(agent)
    const lift = scope.ctx.tools.restrict({ deny: ['selected'] })
    expect((await call()).isError).toBe(true)
    lift()
    remove()
    ctx.tools.register(label('selected', 'replacement'))
    expect((await call()).isError).toBe(true)
    const later = Tools.ToolStep.capture(ctx.tools, agent)
    expect(await ctx.tools.execute({ agent, toolStep: later, signal, callId: ToolCallId('next'), name: 'selected', arguments: {} })).toMatchObject({ isError: false, value: 'replacement' })
    expect((await ctx.tools.execute({ agent: {} as Agent, toolStep: later, signal, callId: ToolCallId('foreign'), name: 'selected', arguments: {} })).isError).toBe(true)
  })
})
