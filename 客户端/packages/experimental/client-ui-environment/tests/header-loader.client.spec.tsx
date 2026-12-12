/** Accessible header entry and explicit confirmation reach the real Host selection through the real Gateway. */
import { join } from 'node:path'
import { Context, type Plugin } from '@deepseek-ai/cordis'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { pluginRecordOf } from '@deepseek-ai/dsh-session'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished } from 'vitest'
import { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'
import { composition, featureModule, load } from './fixtures/composition.ts'
import { headerFixture } from './fixtures/header.tsx'

it('renders the optional header selector, preserves cwd until confirmation, and removes its entry on unload', async () => {
  const { ctx: host, agent, root, checkout, peer } = await composition()
  const client = new Context()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  onTestFinished(async () => {
    try { await act(async () => { unmount?.(); await client.fiber.dispose() }) } finally { container.remove() }
  })
  const access = new ClientAccessState({ type: 'baseline', owner: true })
  const dispatch = host.connection.createSharedFetchHandler('/api')
  const feature = await featureModule('../../src/client/index.ts')
  const plugins: Record<string, Plugin> = { typert: Typert, gateway: Gateway, renderer: Renderer,
    connection: { apply: (ctx) => { installConnection(ctx, { interactions: 'none', transport: {
      fetch: (input, init) => dispatch.fetch(new Request(new URL(input, 'http://127.0.0.1/'), init), peer),
      openStream: (endpoint, payload, signal, uplink) => (async function* () {
        yield* await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? (async function* () {})(), peer, signal)
      })(),
    } }) } },
    locale: { inject: ['slots'], apply: (ctx) => {
      const locale = new LocaleRuntime(ctx)
      locale.setLocale('en')
      ctx.provide('locale', locale)
      ctx.slots.installLocale(locale)
    } },
    access: { apply: (ctx) => { ctx.provide('remoteAccess', { source: (kind: string, id: string, action: string) =>
      kind === 'global' ? access.global(action) : access.resource(kind, id, action) }) } },
    frame: headerFixture(host, agent, access),
  }
  if (feature !== undefined) plugins.feature = feature
  await load(client, root, 'client', plugins, Object.keys(plugins).map(name => ({ name: 'cordis:' + name })))
  expect(client.get('remote')).toBeDefined()
  expect(client.get('locale')).toBeDefined()
  expect(client.slots.spec('conversation.session.header.utilities')).toEqual({ kind: 'list', scope: 'session' })
  await act(async () => { unmount = client.uiRenderer.mount(container) })
  expect(screen.getByRole('main', { name: 'Environment fixture' })).toBeDefined()
  const trigger = screen.queryByRole('button', { name: 'Execution environment' })
  expect(trigger, 'the ready header has no actual environment selection entry').not.toBeNull()
  if (trigger === null) return
  const before = agent.session.snapshotEvents().length
  await act(async () => { fireEvent.click(trigger) })
  const dialog = await screen.findByRole('dialog', { name: 'Execution environment' })
  expect(dialog).toBeDefined()
  await waitFor(() => { expect(screen.getByRole('button', { name: 'Checkout' })).toBeDefined() })
  fireEvent.click(screen.getByRole('button', { name: 'Checkout' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Working directory' }), { target: { value: 'nested' } })
  expect(agent.session.snapshotEvents()).toHaveLength(before)
  expect(host.toolEnvironments.selectionOf(agent.session)).toEqual({ host: 'local', cwd: root })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm environment' })) })
  await waitFor(() => {
    expect(host.toolEnvironments.selectionOf(agent.session)).toEqual({ host: 'checkout', cwd: join(checkout, 'nested') })
  })
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(host.workingDirectory.get(agent.session)).toBe(root)
  expect(agent.session.snapshotEvents().map(pluginRecordOf).filter(value => value?.type === 'plugin:tool-environment/selection')).toHaveLength(1)
  const entry = [...client.loader.entries()].find(value => value.options.name === 'cordis:feature')
  if (entry?.fiber === undefined) throw new Error('Expected the exact Client feature Loader fiber')
  const fiber = entry.fiber
  await act(async () => { const first = fiber.dispose(); client.loader.remove(entry.id); await first })
  expect(screen.queryByRole('button', { name: 'Execution environment' })).toBeNull()
  expect(client.get('remote.environmentOption')).toBeUndefined()
  expect(host.toolEnvironments.selectionOf(agent.session)).toMatchObject({ host: 'checkout' })
}, 30_000)
