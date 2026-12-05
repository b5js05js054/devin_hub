// @vitest-environment jsdom
/** Shipped prompt settings and conversation dock over the real client Loader and slots. */
import { existsSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import * as React from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as Modules from '@deepseek-ai/dsh-client-modules/client'
import type { ClientBundleRegistration, ClientModuleLoaderTarget } from '@deepseek-ai/dsh-client-modules/client'
import * as UiRenderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as Primitives from '@deepseek-ai/dsh-client-ui-primitives'
import * as Store from '@deepseek-ai/dsh-client-store'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionReference, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import * as UiSession from '@deepseek-ai/dsh-client-ui-session/client'
import { ModelDirectoryResolver } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { allowAllAccessPlugin, TestRemote, TestSessions } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as UiSettings from '@deepseek-ai/dsh-client-ui-settings/client'
import { graphFromRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import { bootClient } from '@deepseek-ai/dsh-client-web/src/boot-client.ts'
import type { SettingsNamespaceView, SettingsPathOpView } from '@deepseek-ai/dsh-settings/types'

const SELF = 'bailan-builtin-prompts'
const OWNER = 'test-prompt-settings-owner'
const PROVIDER = 'test-prompt-settings-provider'
const BUNDLE = resolve(import.meta.dirname, '../bundled-plugins/bailan-builtin-prompts/client.js')
const defaults = { infiniteGen2Enabled: false, gptInstructEnabled: false }
const schema = Schema.object({
  infiniteGen2Enabled: Schema.boolean().default(false),
  gptInstructEnabled: Schema.boolean().default(false),
})
type Settings = typeof defaults
type Answer<T> = { ok: true; value: T } | { ok: false; error: Error }

function ok<T>(value: T): Answer<T> { return { ok: true, value } }

function view(value: Settings = defaults, revision = 3): SettingsNamespaceView {
  return {
    ns: 'builtin-prompts', value, revision,
    schema: JSON.parse(JSON.stringify(schema.toJSON())) as SettingsNamespaceView['schema'],
    autoGenerate: false, applies: 'live', secrets: [],
  }
}

function described(value: Settings = defaults, writable = true, available = true) {
  return ok({ writable, hasDocument: true, namespaces: available ? [view(value)] : [] })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function General({ renderSlot }: PropsRenderSlots<'settings.general.item' | 'main.conversation'>) {
  return React.createElement('main', null, renderSlot('settings.general.item', {}), renderSlot('main.conversation', {}))
}

function Composer({ useSession, renderSlot }: PropsRuntime<'main.conversation'> & PropsRenderSlots<'conversation.input.dock'>) {
  const session = useSession(snapshot => snapshot)
  return session === undefined ? null : renderSlot('conversation.input.dock', {
    session, input: { draft: '', draftRev: 0, phase: 'plain', attachmentIds: [], occurrences: [], queue: [] },
  })
}

const catalog: ModelCatalog = {
  default: { provider: 'local', model: 'deepseek-v4-pro' },
  routableProviders: ['local'],
  groups: [{ id: 'local', name: 'Local', models: [
    { id: 'deepseek-v4-pro', name: 'Pro' }, { id: 'deepseek-flash', name: 'Flash' },
    { id: 'deepseek-v4.1-flash-free', name: 'Free' }, { id: 'deepseek-v4-pro-preview', name: 'DeepSeek' },
    { id: 'gpt-6-astra', name: 'GPT' },
  ] }],
  failures: [],
}

async function fixture(initial: ReturnType<typeof described> | Promise<ReturnType<typeof described>> = described()) {
  expect(existsSync(BUNDLE), 'the bundled client settings entry is shipped').toBe(true)
  const ctx = new Context()
  const settings = {
    describe: vi.fn(() => Promise.resolve(initial)),
    mutate: vi.fn<(ns: string, ops: readonly SettingsPathOpView[], revision?: number) => Promise<Answer<SettingsNamespaceView>>>(),
  }
  const sessions = new TestSessions(async action => { await act(action) }, ctx)
  ctx.provide('sessions', sessions)
  const modelCatalog = vi.fn(() => Promise.resolve(ok(catalog)))
  const remote = new TestRemote(ctx, { settings, session: { modelCatalog } })
  let locale!: LocaleRuntime
  const provider = {
    inject: ['slots'],
    apply(scope: Context) {
      scope.plugin(allowAllAccessPlugin)
      scope.plugin(UiSession)
      scope.plugin(ModelDirectoryResolver)
      scope.plugin(UiSettings)
      locale = new LocaleRuntime(scope)
      locale.setLocale('en')
      scope.provide('locale', locale)
      scope.slots.installLocale(locale)
    },
  }
  const owner = {
    inject: ['slots'],
    apply(scope: Context) {
      scope.slots.register({ name: 'root', children: {
        'settings.general.item': { kind: 'list', scope: 'root' },
        'main.conversation': { kind: 'single', scope: 'session-maybe' },
      } }, General)
      scope.slots.register({ name: 'main.conversation', children: {
        'conversation.input.dock': { kind: 'list', scope: 'session' },
      } }, Composer)
    },
  }
  const target: ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: [],
    load(registration: ClientBundleRegistration) { this.pendingQueue.push(registration) },
    create(options) { return Modules.createClientModuleSystem(this, { id: '@deepseek-ai/dsh-client-modules', exports: Modules }, options) },
  }
  runInNewContext(readFileSync(BUNDLE, 'utf8'), { window: { __ModuleLoader__: target }, document, console })
  expect(target.pendingQueue.map(row => row.id)).toEqual([SELF])
  const exportedFactory = target.pendingQueue[0]!.factory
  target.pendingQueue[0] = {
    id: SELF,
    factory(require) {
      const plugin = exportedFactory(require)
      expect(plugin.name).toBe(SELF)
      return plugin
    },
  }
  for (const [id, plugin] of [
    ['@deepseek-ai/dsh-client-ui-renderer', UiRenderer], [PROVIDER, provider], [OWNER, owner],
  ] as const) target.load({ id, factory: () => plugin })
  const names = [SELF, OWNER, PROVIDER, '@deepseek-ai/dsh-client-ui-renderer']
  const system = target.create({
    boot: graphFromRoster(names.map(name => ({ name, inject: [], immediately: false }))),
    staticModules: { react: React, '@deepseek-ai/dsh-client-ui-primitives': Primitives, '@deepseek-ai/dsh-client-store': Store },
    loadBundle: url => Promise.reject(new Error('Unexpected bundle request: ' + url)),
  })
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  let main: SessionReference | undefined
  onTestFinished(async () => {
    await act(async () => { unmount?.(); unmount = undefined; main?.release(); await ctx.fiber.dispose() })
    container.remove()
  })
  await act(async () => { await bootClient({ ctx, modules: system, manifest: system.manifest }) })
  const mount = () => { act(() => { unmount = ctx.uiRenderer.mount(container) }) }
  mount()
  const entry = (name: string) => [...ctx.loader.entries()].find(row => row.options.name === name)!
  return {
    ctx, settings, remote, locale, sessions, modelCatalog, mount,
    async selectSession(target: SessionTarget) {
      await act(async () => {
        main?.release()
        main = sessions.retain(target, { source: 'mainView' })
        await main.ready
      })
    },
    unmount() { act(() => { unmount?.(); unmount = undefined }) },
    async unload(name = SELF) { await act(async () => { await Modules.tearDownEntryFiber(entry(name)) }) },
    async redeclare() { await act(async () => { await entry(OWNER).refresh(); await ctx.loader.await() }) },
  }
}

function toggle(name: string) { return screen.getByRole('switch', { name }) as HTMLButtonElement }
function checked(name: string) { return toggle(name).getAttribute('aria-checked') }

it('shows the next-request preset for a blank DeepSeek session only after the Host accepts the switch', async () => {
  const loading = deferred<ReturnType<typeof described>>()
  const f = await fixture(loading.promise)
  const id = await f.sessions.add({ id: 'new', snapshot: { blank: true } })
  await f.sessions.setProjection(id, 'modelSelection', { lastUsed: null, next: null })
  await f.selectSession(id)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).toBeNull()
  await act(async () => { loading.resolve(described()) })
  expect(status()).toBeNull()
  const pending = deferred<Answer<SettingsNamespaceView>>()
  f.settings.mutate.mockReturnValueOnce(pending.promise)
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(f.settings.mutate).toHaveBeenCalledTimes(1) })
  expect(status()).toBeNull()
  await act(async () => { pending.resolve(ok(view({ ...defaults, infiniteGen2Enabled: true }, 4))) })
  expect((await screen.findByRole('status', { name: 'Infinite Gen 2' })).textContent).toMatch(/enabled.*next request/i)
  f.settings.mutate.mockResolvedValueOnce(ok(view(defaults, 5)))
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(status()).toBeNull() })
})

it('follows the next model of the visible session, including three exact supported IDs', async () => {
  const f = await fixture(described({ ...defaults, infiniteGen2Enabled: true }))
  const first = await f.sessions.add({ id: 'first' })
  const second = await f.sessions.add({ id: 'second' })
  const lastUsed = { provider: 'local', model: 'deepseek-v4-pro' }
  const next = (model: string) => ({ lastUsed, next: { provider: 'local', model } })
  await f.sessions.setProjection(first, 'modelSelection', next('deepseek-flash'))
  await f.sessions.setProjection(second, 'modelSelection', next('gpt-6-astra'))
  await f.selectSession(first)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).not.toBeNull()
  await f.selectSession(second)
  expect(status()).toBeNull()
  await f.sessions.setProjection(first, 'modelSelection', next('deepseek-v4.1-flash-free'))
  expect(status()).toBeNull()
  await f.selectSession(first)
  expect(status()).not.toBeNull()
  await f.sessions.setProjection(first, 'modelSelection', next('deepseek-v4-pro-preview'))
  expect(status()).toBeNull()
  await f.sessions.setProjection(first, 'modelSelection', next('deepseek-v4-pro'))
  expect(status()).not.toBeNull()
})

it('requires an addressed child session to report its own model before showing the preset', async () => {
  const f = await fixture(described({ ...defaults, infiniteGen2Enabled: true }))
  const parentSessionId = await f.sessions.add({ id: 'parent' })
  const childSessionId = await f.sessions.add({ id: 'child' })
  const address = { parentSessionId, childSessionId, mode: 'continuable' as const }
  await f.sessions.updateSessionSnapshot(childSessionId, draft => { draft.subagent = { address, parentAvailable: true } })
  await f.sessions.setProjection(childSessionId, 'modelSelection', { lastUsed: null, next: null })
  await f.selectSession(address)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).toBeNull()
  await f.sessions.setProjection(childSessionId, 'modelSelection', { lastUsed: catalog.default, next: catalog.default })
  expect(status()).not.toBeNull()
})

it('waits for a known projection and a routable model on the reconnected Host', async () => {
  const f = await fixture(described({ ...defaults, infiniteGen2Enabled: true }))
  const id = await f.sessions.add({ id: 'existing' })
  await f.selectSession(id)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).toBeNull()
  const selection = { lastUsed: catalog.default, next: catalog.default }
  await f.sessions.setProjection(id, 'modelSelection', selection)
  expect(status()).not.toBeNull()
  await f.sessions.setProjection(id, 'modelSelection', undefined)
  expect(status()).toBeNull()
  await f.sessions.setProjection(id, 'modelSelection', selection)
  expect(status()).not.toBeNull()
  const reconnect = deferred<Answer<ModelCatalog>>()
  f.modelCatalog.mockReturnValueOnce(reconnect.promise)
  await act(async () => { f.ctx.emit('connection/reset') })
  expect(status()).toBeNull()
  await act(async () => { reconnect.resolve(ok({ ...catalog, routableProviders: [], groups: [] })) })
  expect(status()).toBeNull()
  await act(async () => { f.ctx.emit('connection/reset') })
  await screen.findByRole('status', { name: 'Infinite Gen 2' })
})

it('waits for the replacement Host to confirm settings even when its model catalog is already ready', async () => {
  const enabled = { ...defaults, infiniteGen2Enabled: true }
  const f = await fixture(described(enabled))
  const id = await f.sessions.add({ id: 'retained' })
  await f.sessions.setProjection(id, 'modelSelection', { lastUsed: null, next: catalog.default })
  await f.selectSession(id)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).not.toBeNull()
  const reads = f.settings.describe.mock.calls.length
  const replacement = deferred<ReturnType<typeof described>>()
  f.settings.describe.mockReturnValueOnce(replacement.promise)
  await act(async () => { f.ctx.emit('connection/reset') })
  expect(status()).toBeNull()
  expect(f.settings.describe).toHaveBeenCalledTimes(reads + 1)
  await act(async () => { replacement.reject(new Error('connection lost')) })
  expect(status()).toBeNull()
  f.settings.describe.mockResolvedValueOnce(described(enabled, true, false))
  await act(async () => { f.remote.emit('settings/document-updated', ['builtin-prompts', 5]) })
  expect(status()).toBeNull()
  f.settings.describe.mockResolvedValueOnce(described(enabled))
  await act(async () => { f.remote.emit('settings/document-updated', ['builtin-prompts', 6]) })
  expect(status()).not.toBeNull()
})

it('reports session activity separately from next-request enablement in both locales', async () => {
  const f = await fixture(described({ ...defaults, infiniteGen2Enabled: true }, false))
  const id = await f.sessions.add({ id: 'active' })
  await f.sessions.setProjection(id, 'modelSelection', { lastUsed: null, next: catalog.default })
  await f.selectSession(id)
  const en = () => screen.getByRole('status', { name: 'Infinite Gen 2' }).textContent
  expect(en()).not.toMatch(/running/i)
  await f.sessions.updateSessionSnapshot(id, draft => { draft.running = true })
  expect(en()).toMatch(/session (is )?running/i)
  expect(en()).toMatch(/next request/i)
  await act(async () => { f.locale.setLocale('zh') })
  const zh = () => screen.getByRole('status', { name: '无限二代' }).textContent
  expect(zh()).toMatch(/会话运行中/)
  expect(zh()).toMatch(/下次请求/)
  await f.sessions.updateSessionSnapshot(id, draft => { draft.running = false })
  expect(zh()).not.toMatch(/运行中/)
  expect(zh()).toMatch(/已开启/)
})

it('shows exactly two independent defaults and adopts only Host-accepted values across page remounts', async () => {
  const f = await fixture()
  expect(screen.getAllByRole('switch')).toHaveLength(2)
  expect(checked('Infinite Gen 2')).toBe('false')
  expect(checked('GPT Instruct')).toBe('false')
  expect(f.settings.mutate).not.toHaveBeenCalled()
  const pending = deferred<Answer<SettingsNamespaceView>>()
  f.settings.mutate.mockReturnValueOnce(pending.promise)
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(f.settings.mutate).toHaveBeenCalledWith('builtin-prompts', [{ op: 'set', path: ['infiniteGen2Enabled'], value: true }], 3) })
  expect(checked('Infinite Gen 2')).toBe('false')
  expect(toggle('Infinite Gen 2').disabled).toBe(true)
  expect(toggle('GPT Instruct').disabled).toBe(false)
  expect(screen.getByRole('status').textContent).toMatch(/saving/i)
  f.unmount()
  f.mount()
  expect(toggle('Infinite Gen 2').disabled).toBe(true)
  await act(async () => { pending.resolve(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: false }, 4))) })
  expect(checked('Infinite Gen 2')).toBe('true')
  expect(checked('GPT Instruct')).toBe('false')
  f.settings.mutate.mockResolvedValueOnce(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: true }, 5)))
  fireEvent.click(toggle('GPT Instruct'))
  await waitFor(() => { expect(checked('GPT Instruct')).toBe('true') })
  expect(f.settings.mutate).toHaveBeenLastCalledWith('builtin-prompts', [{ op: 'set', path: ['gptInstructEnabled'], value: true }], 4)
  f.unmount()
  f.mount()
  expect(checked('Infinite Gen 2')).toBe('true')
  expect(checked('GPT Instruct')).toBe('true')
  expect(f.settings.mutate).toHaveBeenCalledTimes(2)
})

it('lets ConfigForm serialize concurrent requests from the two rows', async () => {
  const f = await fixture()
  const first = deferred<Answer<SettingsNamespaceView>>()
  const second = deferred<Answer<SettingsNamespaceView>>()
  f.settings.mutate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  fireEvent.click(toggle('Infinite Gen 2'))
  fireEvent.click(toggle('GPT Instruct'))
  await waitFor(() => { expect(f.settings.mutate).toHaveBeenCalledTimes(1) })
  expect(screen.getAllByRole('switch').every(node => (node as HTMLButtonElement).disabled)).toBe(true)
  await act(async () => { first.resolve(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: false }, 4))) })
  await waitFor(() => { expect(f.settings.mutate).toHaveBeenCalledTimes(2) })
  expect(f.settings.mutate).toHaveBeenLastCalledWith('builtin-prompts', [{ op: 'set', path: ['gptInstructEnabled'], value: true }], 4)
  await act(async () => { second.resolve(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: true }, 5))) })
  expect(checked('Infinite Gen 2')).toBe('true')
  expect(checked('GPT Instruct')).toBe('true')
})

it('reports Host refusal without claiming success and permits a retry', async () => {
  const f = await fixture()
  f.settings.mutate.mockResolvedValueOnce({ ok: false, error: new Error('private host detail') })
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toMatch(/not accepted/i) })
  expect(checked('Infinite Gen 2')).toBe('false')
  expect(checked('GPT Instruct')).toBe('false')
  expect(toggle('Infinite Gen 2').disabled).toBe(false)
  expect(document.body.textContent).not.toContain('private host detail')
  expect(f.settings.describe).toHaveBeenCalledTimes(2)
  f.settings.mutate.mockResolvedValueOnce(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: false }, 4)))
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(checked('Infinite Gen 2')).toBe('true') })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('reports a transport failure in the active locale and keeps the accepted Host value', async () => {
  const f = await fixture(described({ infiniteGen2Enabled: false, gptInstructEnabled: true }))
  await act(async () => { f.locale.setLocale('zh') })
  f.settings.mutate.mockRejectedValueOnce(new Error('socket secret detail'))
  fireEvent.click(toggle('GPT Instruct'))
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toMatch(/无法确认.*连接/) })
  expect(checked('GPT Instruct')).toBe('true')
  expect(toggle('GPT Instruct').disabled).toBe(false)
  expect(document.body.textContent).not.toContain('socket secret detail')
})

it.each(['loading', 'read-only', 'unavailable'] as const)('disables both controls while %s and follows refreshed Host state', async (state) => {
  const loading = deferred<ReturnType<typeof described>>()
  const f = await fixture(state === 'loading' ? loading.promise : described(defaults, state !== 'read-only', state !== 'unavailable'))
  expect(screen.getAllByRole('switch').every(node => (node as HTMLButtonElement).disabled)).toBe(true)
  fireEvent.click(toggle('Infinite Gen 2'))
  expect(f.settings.mutate).not.toHaveBeenCalled()
  if (state === 'loading') await act(async () => { loading.resolve(described({ infiniteGen2Enabled: true, gptInstructEnabled: false })) })
  else {
    f.settings.describe.mockResolvedValueOnce(described({ infiniteGen2Enabled: true, gptInstructEnabled: false }))
    await act(async () => { f.remote.emit('settings/document-updated', ['builtin-prompts', 4]) })
  }
  await waitFor(() => { expect(toggle('Infinite Gen 2').disabled).toBe(false) })
  expect(checked('Infinite Gen 2')).toBe('true')
})

it('updates Chinese and English names and explains supported releases and next-request timing', async () => {
  const f = await fixture()
  expect(screen.getByText(/DeepSeek/).textContent).toMatch(/next request/i)
  expect(screen.getByText(/gpt-5.6-sol/).textContent).toMatch(/stable.*gpt-6-astra.*gpt-6.1-sol.*pre-release.*next request/i)
  const node = toggle('Infinite Gen 2')
  await act(async () => { f.locale.setLocale('zh') })
  expect(toggle('无限二代')).toBe(node)
  expect(screen.getByText(/DeepSeek/).textContent).toMatch(/下一次请求生效/)
  expect(screen.getByText(/gpt-5.6-sol/).textContent).toMatch(/稳定版.*gpt-6-astra.*gpt-6.1-sol.*预发布.*下一次请求生效/)
})

it.each(['rejected', 'transport'] as const)('retains pending and %s feedback when settings slots are redeclared', async (failure) => {
  const f = await fixture()
  const pending = deferred<Answer<SettingsNamespaceView>>()
  f.settings.mutate.mockReturnValueOnce(pending.promise)
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(f.settings.mutate).toHaveBeenCalledTimes(1) })
  f.unmount()
  await f.unload(OWNER)
  await f.redeclare()
  f.mount()
  const disabledWhileSaving = toggle('Infinite Gen 2').disabled
  const savingWhilePending = screen.queryByRole('status')?.textContent
  fireEvent.click(toggle('Infinite Gen 2'))
  await act(async () => {
    if (failure === 'rejected') pending.resolve({ ok: false, error: new Error('private host detail') })
    else pending.reject(new Error('private transport detail'))
  })
  expect(disabledWhileSaving).toBe(true)
  expect(savingWhilePending).toMatch(/saving/i)
  expect(screen.getByRole('alert').textContent).toMatch(failure === 'rejected' ? /not accepted/i : /could not confirm/i)
  expect(checked('Infinite Gen 2')).toBe('false')
  expect(toggle('Infinite Gen 2').disabled).toBe(false)
  expect(f.settings.mutate).toHaveBeenCalledTimes(1)
  f.settings.mutate.mockResolvedValueOnce(ok(view({ infiniteGen2Enabled: true, gptInstructEnabled: false }, 4)))
  fireEvent.click(toggle('Infinite Gen 2'))
  await waitFor(() => { expect(checked('Infinite Gen 2')).toBe('true') })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('rejoins redeclared settings and conversation slots and retracts the live status on disposal', async () => {
  const f = await fixture(described({ ...defaults, infiniteGen2Enabled: true }))
  const id = await f.sessions.add({ id: 'open' })
  await f.sessions.setProjection(id, 'modelSelection', { lastUsed: null, next: catalog.default })
  await f.selectSession(id)
  const status = () => screen.queryByRole('status', { name: 'Infinite Gen 2' })
  expect(status()).not.toBeNull()
  f.unmount()
  await f.unload(OWNER)
  expect(f.ctx.slots.entries('settings.general.item')).toHaveLength(0)
  expect(f.ctx.slots.entries('conversation.input.dock')).toHaveLength(0)
  await f.redeclare()
  f.mount()
  expect(screen.getAllByRole('switch')).toHaveLength(2)
  expect(status()).not.toBeNull()
  await f.unload()
  expect(status()).toBeNull()
  expect(f.ctx.slots.entries('conversation.input.dock')).toHaveLength(0)
  expect(screen.queryAllByRole('switch')).toHaveLength(0)
  expect(f.ctx.slots.entries('settings.general.item')).toHaveLength(0)
  expect(f.locale.bind('builtin-prompts')('infinite.title')).toBe('infinite.title')
  expect(document.querySelector('style[data-builtin-prompts]')).toBeNull()
  expect(f.settings.mutate).not.toHaveBeenCalled()
})
