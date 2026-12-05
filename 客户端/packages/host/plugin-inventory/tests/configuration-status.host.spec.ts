import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { installModelSelectionProjection } from '../../../api/session-controller/src/model-selection-projection.ts'
import type { ModelCatalog, SessionProjectionsValue } from '@deepseek-ai/dsh-api-session-controller/types'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished, vi } from 'vitest'
import PluginInventoryGateway from '../src/index.ts'

const secret = 'TEST-ONLY-SECRET-SENTINEL'
const route = { provider: 'local', model: 'owl' }
const levels = ['low', 'high'].map(id => ({ id, name: secret }))
function catalog(): ModelCatalog {
  return { default: route, routableProviders: ['local'], failures: [{ id: 'offline', name: secret, message: secret }],
    groups: [{ id: 'local', name: secret, models: [{ id: 'owl', name: secret, description: secret,
      reasoning: { efforts: levels, defaultEffort: 'high' } }] }],
  }
}

async function harness() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Loader)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  installModelSelectionProjection(ctx)
  await ctx.plugin(PluginInventoryGateway)
  const modelCatalog = vi.fn(async () => catalog())
  const projections = vi.fn(async (): Promise<SessionProjectionsValue> => null)
  ctx.provide('sessionController', { modelCatalog, projections } as never)
  const inventory = ctx.get('pluginInventory') as PluginInventoryGateway
  const read = (id: SessionId | null) => inventory.status(id, new AbortController().signal)
  return { ctx, read, modelCatalog, projections, inventory }
}

it('uses adapter defaults after a request, and recognizes an identical subsequent explicit selection', async () => {
  const { ctx, read } = await harness()
  const session = ctx.sessions.create()
  const selected = { ...route, reasoningEffort: ReasoningEffortId('low') }
  expect((await read(session.id)).model).toEqual({ ...route, source: 'deployment', effort: 'high', effortSource: 'adapter', availability: 'available' })
  session.append('request/header', { header: { config: selected, adapterDefaults: { reasoningEffort: true } }, reason: 'initial' })
  expect((await read(session.id)).model).toMatchObject({ source: 'request', effort: 'high', effortSource: 'adapter' })
  session.append('model/selection', selected)
  expect((await read(session.id)).model).toMatchObject({ source: 'selection', effort: 'low', effortSource: 'selection' })
  session.append('request/header', { header: { config: selected }, reason: 'change' })
  expect((await read(session.id)).model).toMatchObject({ source: 'request', effort: 'low', effortSource: 'request' })
  session.append('model/selection', { ...route, reasoningEffort: 'removed-level' })
  expect((await read(session.id)).model).toMatchObject({ source: 'selection', effort: 'removed-level', effortUnlisted: true })
  session.append('model/selection', { provider: 'offline', model: 'owl' })
  const status = await read(session.id)
  expect(status.model?.availability).toBe('provider-failed')
  expect(JSON.stringify(status)).not.toContain(secret)
  session.append('model/selection', { provider: 'local', model: 'missing' })
  expect((await read(session.id)).model?.availability).toBe('model-unlisted')
})

it('keeps cold saved routes and unobservable selections distinct without bringing an Agent online', async () => {
  const { ctx, read, projections, modelCatalog, inventory } = await harness()
  const id = 'sleeping' as SessionId
  for (const value of [null, { kind: 'migration-required', values: {} }] as const) {
    projections.mockResolvedValue(value)
    expect(await read(id)).toMatchObject({ model: null, modelUnavailable: 'selection-unavailable', tools: null, toolsUnavailable: 'session-inactive' })
  }
  const committed = { ...route, reasoningEffort: 'low' }
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 1, values: { modelSelection: { lastUsed: committed, next: committed } } })
  expect((await read(id)).model).toEqual({ ...route, source: 'projection', availability: 'available' })
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 2, values: { modelSelection: { lastUsed: committed, next: route }, agentPreset: 'removed' } })
  expect(await read(id)).toMatchObject({ model: { source: 'selection', effort: 'high', effortSource: 'adapter' }, plugins: { preset: { id: 'removed', state: 'missing' } } })
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 0, values: { modelSelection: { lastUsed: null, next: null } } })
  expect((await read(id)).model?.source).toBe('deployment')
  modelCatalog.mockRejectedValue(new Error(secret))
  expect(await read(null)).toMatchObject({ model: null, modelUnavailable: 'catalog-unavailable', tools: null, toolsUnavailable: 'registry-unavailable' })
  expect(ctx.sessions.get(id)).toBeUndefined()
  const aborted = new AbortController()
  aborted.abort()
  await expect(inventory.status(id, aborted.signal)).rejects.toThrow()
})

it('reports live scope, the actual preset revision, and sanitized diagnostic states independently', async () => {
  const { ctx, read, projections } = await harness()
  const id = 'active' as SessionId
  const agent = { id, ctx }
  const getAgent = vi.fn((): typeof agent | undefined => agent)
  ctx.provide('agents', { get: getAgent } as never)
  const schemas = vi.fn((scope?: object) => (scope ? ['read_notes', 'scope_only'] : ['read_notes', 'masked', 'https://a:' + secret + '@example.invalid'])
    .map(name => ({ name, description: secret, parameters: { apiKey: secret } })))
  ctx.provide('tools', { schemas } as never)
  const row = { moduleName: 'pseudo:plugin', entryId: 'conditional', enabled: 'conditional', condition: secret, meta: { description: secret } }
  const compositions = vi.fn(async () => [
    { id: 'reviewer', name: secret, isDefault: true, rows: [row] },
    { id: 'retired', name: secret, isDefault: false, broken: secret, rows: [] },
  ])
  ctx.provide('agentPresets', { compositionInventory: compositions,
    inspectCompositions: () => [{ id: 'reviewer', modules: [{ moduleName: 'old-generation', baseUrl: 'https://x:' + secret + '@example.invalid' }] }],
  } as never)
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 3, values: { agentPreset: 'retired' } })
  const disposeSelection = ctx.on('agent/current-model', () => ({ ...route, reasoningEffort: ReasoningEffortId('low') }))
  const status = await read(id)
  expect(status.model).toMatchObject({ source: 'live', effortSource: 'live', effort: 'low' })
  disposeSelection()
  expect(status.tools).toEqual({ source: 'session', names: ['read_notes', 'scope_only'], hidden: ['masked'] })
  expect(status.plugins?.preset).toMatchObject({ id: 'reviewer', activeModules: ['old-generation'], rows: [
    { entryId: 'conditional', moduleName: 'pseudo:plugin', enabled: 'conditional', fiberPhase: null },
  ] })
  expect(JSON.stringify(status)).not.toContain(secret)
  getAgent.mockReturnValue(undefined)
  expect((await read(id)).plugins?.preset).toMatchObject({ id: 'retired', state: 'broken' })
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 4, values: { agentPreset: null } })
  expect((await read(id)).plugins).toEqual({ global: [] })
  projections.mockRejectedValue(new Error(secret))
  expect((await read(id)).plugins?.presetUnavailable).toBe(true)
  ctx.provide('pluginManager', {} as never)
  const deployment = await read(null)
  expect(deployment).not.toHaveProperty('managementAvailable')
  expect(deployment.plugins?.preset?.id).toBe('reviewer')
  expect(JSON.stringify(deployment)).not.toContain(secret)
  getAgent.mockReturnValue(agent)
  ctx.on('agent/current-model', () => { throw new Error(secret) })
  const unavailable = await read(id)
  expect(unavailable).toMatchObject({ model: null, modelUnavailable: 'selection-unavailable', tools: { source: 'session' } })
  expect(JSON.stringify(unavailable)).not.toContain(secret)
  compositions.mockRejectedValue(new Error(secret))
  schemas.mockImplementation(() => { throw new Error(secret) })
  expect(await read(null)).toMatchObject({ model: { availability: 'available' }, tools: null, toolsUnavailable: 'registry-unavailable', plugins: null })
})

it('reports invalid routes and isolated optional registry failures without exposing configuration text', async () => {
  const { ctx, read, modelCatalog, projections } = await harness()
  const id = 'observing' as SessionId
  const agent = { ctx }
  ctx.provide('agents', { get: () => agent } as never)
  ctx.provide('agentPresets', { compositionInventory: async () => [], inspectCompositions() { throw new Error(secret) } } as never)
  const selected = { ...route, reasoningEffort: ReasoningEffortId('low') }
  projections.mockResolvedValue({ kind: 'sequenced', asOfSeq: 1, values: { modelSelection: { next: selected, lastUsed: null } } })
  expect((await read(id)).model).toMatchObject({ source: 'selection', effort: 'low' })
  const select = vi.fn(() => selected)
  ctx.on('agent/current-model', select)
  for (const current of [selected, { ...selected, provider: 'absent' }, { ...selected, model: 'absent' }, { ...selected, reasoningEffort: ReasoningEffortId('high') }]) {
    select.mockReturnValue(current)
    const result = await read(id)
    expect(result.plugins).toBeNull()
    expect(result.model).toMatchObject({ source: current === selected ? 'selection' : 'live', provider: current.provider, model: current.model })
    expect(JSON.stringify(result)).not.toContain(secret)
  }
  for (const invalid of [{ provider: 'https://' + secret, model: 'owl' }, { provider: 'local', model: '../' + secret }]) {
    modelCatalog.mockResolvedValue({ ...catalog(), default: invalid })
    expect((await read(null)).modelUnavailable).toBe('selection-unavailable')
  }
  const session = ctx.sessions.create()
  vi.spyOn(ctx.sessionProjections, 'stateOf').mockReturnValue(undefined)
  const result = await read(session.id)
  expect(result.model?.source).toBe('live')
})
