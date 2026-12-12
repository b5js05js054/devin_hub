/** Actual Host and browser Loaders; only the authenticated Relay hop is a local carrier. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import * as Resources from '@deepseek-ai/dsh-client-resources/client'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRenderSlots, ScopedStandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { renderSessionArea } from '@deepseek-ai/dsh-client-ui-session/src/client/session-provider.tsx'
import { act, within } from '@testing-library/react'
import { expect, onTestFinished } from 'vitest'
import * as LiveShare from '../src/client/index.ts'
import { composition } from './composition.ts'

export const actor = { providerId: 'fixture', tenantId: 'local', subjectId: 'alice' }

function Frame({ renderSlot }: PropsRenderSlots<'conversation.session.header.utilities' | 'main'>) {
  return <main aria-label="LiveShare fixture">
    <header>{renderSlot('conversation.session.header.utilities', {})}</header>
    {renderSlot('main', {}, { entryKey: 'liveshare' })}
  </main>
}

/** Boot the real LiveShare Client against its Host, without starting any network connection or login. */
export async function bootViewer(options: { viewer?: boolean; disabled?: boolean } = {}) {
  const { ctx: host, root, model } = await composition()
  const source = await host.agents.create({ sessionId: SessionId('viewer-source'), meta: { cwd: root },
    agentOptions: { provider: 'owner', model: 'private' } })
  source.agent.followup(createUserMessage({
    content: [{ type: 'text', text: 'Fixture shared question' }], source: { kind: 'user' },
  }))
  await source.agent.whenIdle()
  const events = await source.agent.session.readEvents()
  expect(events.flatMap(event => event.type === 'turn/end' ? [event.data.reason] : [])).toEqual([{ kind: 'completed' }])
  expect(model.requests).toHaveLength(1)
  expect(model.requests[0]).toMatchObject({ provider: 'owner', model: 'private' })
  const shares = host.liveshareShares
  const share = await shares.create({ sessionId: source.agent.id })
  await shares.grant({ shareId: share.shareId, actor, permissions: { read: true, write: false, fork: false } })
  const reader = shares.connect(share.shareId, actor)
  const target = { sessionId: source.agent.id, transport: { actor, closed: reader.peer.signal,
    exchange: (text: string, signal?: AbortSignal) => reader.exchange(text, signal) } }
  const ctx = new Context()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  onTestFinished(async () => {
    try { await act(async () => { unmount?.(); await ctx.fiber.dispose() }) }
    finally { container.remove(); await reader.close() }
  })
  const owner = host.connection.createPeer({ principal: { kind: 'owner' } })
  const endpoint = host.connection.createSharedFetchHandler('/api')
  const endpoints: string[] = []
  const carrier = { apply(scope: Context) {
    installConnection(scope, { interactions: 'none', transport: { rpc: createWebConnectionRpc((input, init) => {
      const url = new URL(String(input), 'http://localhost/')
      endpoints.push(url.pathname)
      return endpoint.fetch(new Request(url, init), owner)
    }, (name, payload, signal, uplink) => host.typertGateway.wireStream.open(name, payload, uplink ?? empty(), owner, signal)) } })
    if (options.viewer) scope.provide('liveshareViewer', target)
  } }
  const frame = { inject: ['slots'], apply(scope: Context) {
    const current: ScopedStandardSourceBinding = { key: source.agent.id, ctx: scope, hooks: {}, keyedHooks: {},
      props: { sessionId: source.agent.id } }
    const binding = { getSnapshot: () => current, subscribe: () => () => {} }
    scope.slots.installScope('session', { current: binding, bindingSource: () => binding, renderArea: renderSessionArea })
    const locale = new LocaleRuntime(scope)
    scope.provide('locale', locale)
    scope.slots.installLocale(locale)
    locale.setLocale('en')
    scope.slots.register({ name: 'root', children: {
      'conversation.session.header.utilities': { kind: 'list', scope: 'session' },
      'main': { kind: 'keyed', scope: 'root' },
    } }, Frame)
  } }
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, live: LiveShare, renderer: Renderer, resources: Resources,
    gateway: Gateway, typert: Typert, carrier, frame })
  const file = join(root, 'viewer.cordis.yml')
  await writeFile(file, JSON.stringify([
    { id: 'liveshare-client', name: 'cordis:live', disabled: options.disabled === true },
    { name: 'cordis:resources' }, { name: 'cordis:frame' }, { name: 'cordis:renderer' },
    { name: 'cordis:gateway' }, { name: 'cordis:typert' }, { name: 'cordis:carrier' },
  ]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await ctx.loader.await()
  // Loader awaits entry fibers; injected children can fail after their parent's apply returned.
  for (const runtime of ctx.registry.values()) {
    for (const fiber of runtime.fibers) {
      try { await fiber.await() } catch (error) {
        throw new Error(`LiveShare Client child ${runtime.name ?? runtime.callback.name} failed: ${String(error)}`, { cause: error })
      }
    }
  }
  expect([...ctx.loader.entries()].filter(row => row.fiber === undefined && row.options.disabled !== true)
    .map(row => row.options.name)).toEqual([])
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const entry = [...ctx.loader.entries()].find(row => row.options.id === 'liveshare-client')
  return { ctx, host, container, view: within(container), reader, shares, share, source, model, target, endpoints, entry }
}

async function* empty(): AsyncIterable<never> {}
