// @vitest-environment jsdom
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import * as pluginsSection from '@deepseek-ai/dsh-client-ui-settings-plugins/client'
import type { EffectiveConfigurationStatus } from '@deepseek-ai/dsh-host-plugin-inventory/types'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as inventory from '../src/client/index.ts'

const snapshot: EffectiveConfigurationStatus = {
  model: { source: 'deployment', provider: 'local-engine', model: 'owl-small', effort: 'low', effortSource: 'adapter', availability: 'available' },
  tools: { source: 'global', names: ['read_notes'], hidden: [] },
  plugins: { global: [{ moduleName: '@sample/notes', entryId: 'notes', enabled: true, fiberPhase: 'active' }] },
}
async function settings(status: (id: string | null, signal: AbortSignal) => Promise<object>) {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  locale.setLocale('en')
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('modules', {
    entries: { state: createSnapshotStore({ syncing: false, failures: [] }) },
  } as never)
  runtime.remote.provideNamespaces({ pluginInventory: { list: async () => ({ ok: true, value: { entries: [] } }), status } })
  await runtime.declare({ 'settings.section': { kind: 'list', scope: 'root' } })
  await runtime.mount(pluginsSection)
  await runtime.mount(inventory)
  runtime.renderSlot('settings.section', { close() {} }, { only: 'plugins' })
  await screen.findByText('No plugins are available.')
  return { runtime, locale }
}

it('opens effective configuration through Plugins settings and reads the deployment on demand', async () => {
  const status = vi.fn(async () => ({ ok: true, value: snapshot }))
  const { locale } = await settings(status)
  expect(status).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('tab', { name: 'Effective configuration' }))
  const panel = await screen.findByRole('tabpanel', { name: 'Effective configuration' })
  expect(await within(panel).findByText('owl-small')).toBeTruthy()
  fireEvent.click(within(panel).getByText('Entries · 1'))
  expect(within(panel).getByText('@sample/notes').closest('details')?.open).toBe(true)
  for (const label of ['Deployment default', 'local-engine', 'low', 'Adapter default', 'read_notes', '@sample/notes']) {
    expect(within(panel).getAllByText(label).length).toBeGreaterThan(0)
  }
  expect(status).toHaveBeenCalledWith(null, expect.any(AbortSignal))
  await act(async () => locale.setLocale('zh'))
  expect(screen.getByRole('tab', { name: '生效配置' })).toBeTruthy()
})

it('switches between main conversations, forgets stale replies and retries a failed status read', async () => {
  let finish!: (value: object) => void
  let pendingSignal!: AbortSignal
  let calls = 0
  const status = vi.fn(async (id: string | null, signal: AbortSignal) => {
    if (id === null) return { ok: true, value: snapshot }
    if (id === 'notes-a') {
      pendingSignal = signal
      return new Promise<object>(resolve => { finish = resolve })
    }
    if (calls++ === 0) return { ok: false, error: { code: 'gateway/disconnected', message: 'test-only-secret' } }
    return { ok: true, value: { model: null, modelUnavailable: 'selection-unavailable',
      tools: { source: 'session', names: [], hidden: ['hidden_tool'] }, plugins: { global: [], preset: {
        id: 'reviewer', source: 'session', state: 'missing', rows: [], activeModules: ['old-plugin'],
      } } } }
  })
  const { runtime } = await settings(status)
  for (const name of ['notes-a', 'notes-b']) {
    const id = await runtime.sessions.add({ id: name })
    await act(async () => { await runtime.sessions.retainFor(runtime.ctx, id, { source: 'mainView' }).ready })
  }
  fireEvent.click(screen.getByRole('tab', { name: 'Effective configuration' }))
  await screen.findByText('owl-small')
  const select = screen.getByRole('combobox', { name: 'View configuration for' })
  fireEvent.change(select, { target: { value: 'notes-a' } })
  expect(await screen.findByRole('status')).toBeTruthy()
  expect(screen.queryByText('owl-small')).toBeNull()
  fireEvent.change(select, { target: { value: 'notes-b' } })
  await screen.findByRole('alert')
  expect(pendingSignal.aborted).toBe(true)
  await act(async () => { finish({ ok: true, value: snapshot }) })
  expect(screen.queryByText('owl-small')).toBeNull()
  expect(screen.queryByText('test-only-secret')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByText('hidden_tool')
  expect(screen.getByText('old-plugin')).toBeTruthy()
  expect(screen.getByText('The host does not provide this preset.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh configuration' }))
  await waitFor(() => { expect(calls).toBe(3) })
})

it('shows failed reads, saved effort, and each configuration section when only part of the scope is observable', async () => {
  let value: EffectiveConfigurationStatus = { model: null, tools: null, plugins: null }
  const { runtime } = await settings(async () => ({ ok: true, value }))
  const id = await runtime.sessions.add({ id: 'research' })
  await runtime.sessions.add({ id: 'background' })
  await act(async () => { await runtime.sessions.retainFor(runtime.ctx, id, { source: 'mainView' }).ready })
  fireEvent.click(screen.getByRole('tab', { name: 'Effective configuration' }))
  await screen.findByText('Session model selection unavailable')
  expect(screen.getByText('Tool registry unavailable.')).toBeTruthy()
  expect(screen.getByText('Loader and preset inventory unavailable.')).toBeTruthy()
  const picker = screen.getByRole('combobox') as HTMLSelectElement
  expect(picker.value).toBe(id)
  value = {
    model: { source: 'projection', model: 'saved', provider: 'local', availability: 'provider-failed' },
    tools: null, toolsUnavailable: 'session-inactive', plugins: { global: [], presetUnavailable: true },
  }
  fireEvent.click(screen.getByRole('button', { name: 'Refresh configuration' }))
  await screen.findByText('Effort source unavailable in the saved route')
  expect(screen.getByText('No live agent can report this session’s tools.')).toBeTruthy()
  expect(screen.getByText('Session preset selection unavailable.')).toBeTruthy()
  value = {
    model: { source: 'request', model: 'unlisted', provider: 'local', availability: 'model-unlisted' }, tools: null,
    plugins: { global: [], preset: { source: 'default', id: null, state: 'configured', activeModules: [], rows: [
      { entryId: null, moduleName: null, enabled: 'conditional', fiberPhase: null },
      { entryId: 'masked-module', moduleName: 'masked-module', enabled: false, fiberPhase: 'failed' },
    ] } },
  }
  fireEvent.change(picker, { target: { value: '' } })
  await screen.findByText('No active modules in this session’s preset.')
  expect(screen.getByText('Default preset · Not reported by the host')).toBeTruthy()
  fireEvent.click(screen.getByText('Entries · 2'))
  expect(screen.getByText('masked-module').closest('details')?.open).toBe(true)
  value = {
    model: { source: 'selection', provider: 'local', model: 'owl', effort: 'old', effortSource: 'selection', effortUnlisted: true, availability: 'available' },
    tools: null, plugins: { global: [], preset: { id: 'broken', source: 'default', state: 'broken', rows: [] } },
  }
  fireEvent.click(screen.getByRole('button', { name: 'Refresh configuration' }))
  await screen.findByText('This preset’s composition could not be read.')
  expect(screen.getByText('Effort missing from the model’s current list')).toBeTruthy()
})

it('ignores a rejected read after its conversation loses focus', async () => {
  const { runtime } = await settings(async (id, signal) => {
    if (id === null) return { ok: true, value: snapshot }
    return new Promise<object>((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }) })
  })
  const id = await runtime.sessions.add({ id: 'notes' })
  await act(async () => { await runtime.sessions.retainFor(runtime.ctx, id, { source: 'mainView' }).ready })
  fireEvent.click(screen.getByRole('tab', { name: 'Effective configuration' }))
  await screen.findByRole('status')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } })
  await screen.findByText('owl-small')
  expect(screen.queryByRole('alert')).toBeNull()
})
