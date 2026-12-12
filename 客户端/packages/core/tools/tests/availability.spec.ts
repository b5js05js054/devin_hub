import { Context } from '@deepseek-ai/cordis'
import { bindScopeParent, createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import PtcRuntime, { type PtcRunRequest, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import { describe, expect, it, onTestFinished } from 'vitest'

const signal = new AbortController().signal

async function mount(options: { discovery?: boolean; mode?: 'native' | 'ptc' } = {}): Promise<Context> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, options)
  return ctx
}

async function mint(ctx: Context, id: string): Promise<{ scope: Scope; agent: Agent }> {
  const agent = { id: id as SessionId } as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, agent) }, { inject: ['tools', 'systemPrompt'] }))
  return { scope, agent }
}

function tool(name: string): ToolDefinition {
  return {
    name,
    description: name,
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value as string }] },
    execute: () => Promise.resolve(name),
  }
}

class CapabilityRuntime extends PtcRuntime {
  readonly language: string
  readonly isolation = 'fixture'
  constructor(ctx: Context, config: { language: string }) { super(ctx); this.language = config.language }
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 1000 } }
  run(): Promise<{ logs: string[] }> { return Promise.resolve({ logs: [] }) }
}

describe('ToolRuntime availability projection', () => {
  it('gates declarations and execution per Agent without making unavailable tools discoverable', async () => {
    const ctx = await mount({ discovery: true })
    const first = await mint(ctx, 'selected-first')
    const second = await mint(ctx, 'unselected-second')
    const selected = new WeakSet<object>()
    ctx.tools.register(tool('dynamic'), { available: scope => scope !== undefined && selected.has(scope) })
    expect(ctx.tools.get('dynamic', first.agent)).toBeUndefined()
    expect(ctx.tools.schemas(first.agent).some(value => value.name === 'dynamic')).toBe(false)
    expect(ctx.tools.availability(first.agent).discoverable).toEqual([])
    expect(ctx.tools.isAdmitted('dynamic', first.agent)).toBe(true)
    const call = (agent: Agent) => ctx.tools.execute({ agent, signal, name: 'dynamic', arguments: {}, callId: ToolCallId('gated') })
    expect((await call(first.agent)).isError).toBe(true)
    selected.add(first.agent)
    expect(ctx.tools.get('dynamic', first.agent)?.name).toBe('dynamic')
    expect((await call(first.agent)).isError).toBe(false)
    expect((await call(second.agent)).isError).toBe(true)
    const lift = first.scope.ctx.tools.restrict({ deny: ['dynamic'] })
    expect(ctx.tools.isAdmitted('dynamic', first.agent)).toBe(false)
    expect((await call(first.agent)).isError).toBe(true)
    lift()
    selected.delete(first.agent)
    expect((await call(first.agent)).isError).toBe(true)
  })

  it.each([
    { language: 'typescript', direct: ['run_code'], nested: ['nested', 'tool_discovery'], status: 'available' },
    { language: 'unrenderable', direct: [], nested: [], status: 'unsupported-language' },
  ])('reports executable PTC transport and nested names for $language', async ({ language, direct, nested, status }) => {
    const ctx = await mount({ mode: 'ptc', discovery: true })
    await ctx.plugin(CapabilityRuntime, { language })
    const { scope, agent } = await mint(ctx, 'ptc-ready')
    scope.ctx.tools.register(tool('nested'))
    scope.ctx.tools.register({ ...tool('later'), deferLoading: true })
    expect(ctx.tools.availability(agent)).toEqual({
      mode: 'ptc', visible: ['nested', 'tool_discovery'], discoverable: ['later'], restricted: [], direct, nested,
      runtimeDependencies: { ptcRuntime: status },
    })
    expect((await ctx.tools.execute({ agent, signal, name: 'nested', arguments: {}, callId: ToolCallId('direct') })).isError).toBe(true)
  })

  it('reports resolver-visible, deferred, and restricted names from one scoped view', async () => {
    const ctx = await mount({ discovery: true })
    const { scope, agent } = await mint(ctx, 'live')
    ctx.tools.register(tool('shared'))
    scope.ctx.tools.register(tool('mine'))
    scope.ctx.tools.register({ ...tool('deferred'), deferLoading: true })
    scope.ctx.tools.restrict({ deny: ['shared'] })

    expect(ctx.tools.availability(agent)).toEqual({
      mode: 'native',
      visible: ['mine', 'tool_discovery'],
      discoverable: ['deferred'],
      restricted: ['shared'],
      direct: ['mine', 'tool_discovery'], nested: [],
      runtimeDependencies: { ptcRuntime: 'not-required' },
    })
    const denied = await ctx.tools.execute({ signal, callId: ToolCallId('hidden'), name: 'shared', arguments: {}, agent })
    expect(denied.isError).toBe(true)
  })

  it('reports a denied discovery executor without claiming its deferred tools are discoverable', async () => {
    const ctx = await mount({ discovery: true })
    const { scope, agent } = await mint(ctx, 'discovery-denied')
    ctx.tools.register({ ...tool('later'), deferLoading: true })
    scope.ctx.tools.restrict({ deny: ['tool_discovery'] })
    expect(ctx.tools.get('tool_discovery', agent)).toBeUndefined()
    expect(ctx.tools.availability(agent)).toMatchObject({ discoverable: [], restricted: ['tool_discovery'], direct: [] })
    const denied = await ctx.tools.execute({ agent, signal, name: 'tool_discovery', arguments: { pattern: 'later' }, callId: ToolCallId('discover-denied') })
    expect(denied.isError).toBe(true)
  })

  it('does not report direct PTC calls as runnable when its runtime is missing', async () => {
    const ctx = await mount({ mode: 'ptc' })
    const { scope, agent } = await mint(ctx, 'ptc')
    scope.ctx.tools.register(tool('nested'))

    expect(ctx.tools.availability(agent)).toEqual({
      mode: 'ptc',
      visible: ['nested'],
      discoverable: [],
      restricted: [],
      direct: [], nested: [],
      runtimeDependencies: { ptcRuntime: 'missing' },
    })
  })

  it('separates dormant admitted tools from restricted preset ancestors and preserves own shadowing', async () => {
    const ctx = await mount({ discovery: true })
    const parent = await mint(ctx, 'preset')
    parent.scope.ctx.tools.register(tool('preset-hidden'))
    parent.scope.ctx.tools.register({ ...tool('preset-deferred'), deferLoading: true })
    ctx.tools.register(tool('shadow'))
    const child = await mint(ctx, 'child')
    bindScopeParent(child.agent, parent.agent)
    child.scope.ctx.tools.restrict({ deny: ['preset-hidden', 'shadow'] })
    const remove = child.scope.ctx.tools.register(tool('shadow'))

    expect(ctx.tools.availability(child.agent)).toEqual({
      mode: 'native', visible: ['shadow', 'tool_discovery'], discoverable: ['preset-deferred'],
      restricted: ['preset-hidden'], direct: ['shadow', 'tool_discovery'], nested: [],
      runtimeDependencies: { ptcRuntime: 'not-required' },
    })
    const before = ctx.tools.availability(child.agent)
    expect(ctx.tools.availability(child.agent)).toEqual(before)
    expect(before.visible).not.toContain('preset-deferred')
    remove()
    expect(ctx.tools.availability(child.agent).restricted).toEqual(['preset-hidden', 'shadow'])
  })
})
