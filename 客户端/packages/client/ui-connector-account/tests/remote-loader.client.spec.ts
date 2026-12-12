/** Account Client boot must supply its own generated namespace before observing Host accounts. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, FiberState, type Plugin } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import * as ClientGateway from '@deepseek-ai/dsh-api-gateway/client'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import * as ApiRemotes from '@deepseek-ai/dsh-api-remotes/client'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import Registry from '@deepseek-ai/dsh-typert-registry'
import { TYPERT } from '@deepseek-ai/dsh-client-ui-connector-account/typert'
import type {} from '@deepseek-ai/dsh-client-ui-connector-account/remote'
import { expect, it, onTestFinished } from 'vitest'
import Accounts from '../src/index.ts'
import * as AccountClient from '../src/client/index.ts'
import { BrowserAccounts } from '../src/client/state.ts'
import type { ConnectorOperationId } from '../src/types.ts'

async function load(ctx: Context, directory: string, name: string, plugins: Record<string, Plugin>, rows: object[]): Promise<void> {
  const config = join(directory, name + '.cordis.yml')
  await writeFile(config, JSON.stringify(rows))
  ctx.baseUrl = pathToFileURL(directory).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, ...plugins })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) expect(entry.fiber?.state, name + ': ' + entry.options.name).toBe(FiberState.ACTIVE)
}

it('boots the account Client without a pre-mounted account namespace and withdraws it after real Gateway use', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-account-remote-'))
  const host = new Context()
  const client = new Context()
  const errors: string[] = []
  client.on('internal/error', (error) => { errors.push(error instanceof Error ? error.message : String(error)) })
  onTestFinished(async () => {
    try { await client.fiber.dispose() } finally {
      try { await host.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
    }
  })
  await load(host, directory, 'host', { registry: Registry, gateway: Gateway, access: RemoteAccess, accounts: Accounts,
    connection: { apply: (ctx) => { new HostConnectionService(ctx, []) } },
    descriptors: { inject: ['typert'], apply: (ctx) => { ctx.typert.register(TYPERT) } },
  }, ['registry', 'access', 'connection', 'gateway', 'accounts', 'descriptors'].map(name => ({ name: 'cordis:' + name })))
  const connection = host.connection
  const peer = connection.createPeer({ principal: { kind: 'owner' } })
  const dispatch = connection.createSharedFetchHandler('/api')
  host.effect(() => host.typertGateway.registerRemoteEvents(signal => (async function* () {
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      else signal.addEventListener('abort', () => { resolve() }, { once: true })
    })
  })(), { home: directory }))
  const starts: string[] = []
  const cancelled: ConnectorOperationId[] = []
  const operation = brandString<ConnectorOperationId>('account-operation')
  host.connectorAccounts.register({ key: 'fixture', source: {
    snapshot: () => ({ account: 'ready' }), refresh() {}, observe: () => () => {},
    start: (kind) => { starts.push(kind); return operation }, cancel: async (id) => { cancelled.push(id) },
  }, operations: [{ kind: 'connect' }],
  copy: { title: 'Fixture', hint: 'Fixture account', activation: { title: 'Fixture', body: 'Connect fixture', connect: 'Connect' } },
  present: () => ({ phase: 'connected', status: 'Connected', buttons: [], notes: [] }),
  })
  await load(client, directory, 'client-base', { registry: Registry, gateway: ClientGateway, remotes: ApiRemotes, slots: SlotRegistry,
    locale: { apply: (ctx) => { ctx.provide('locale', new LocaleRuntime(ctx)) } },
    connection: { apply: (ctx) => { installConnection(ctx, { interactions: 'answer', transport: {
      fetch: (input, init) => dispatch.fetch(new Request(new URL(input, 'http://127.0.0.1/'), init), peer),
      openStream: (endpoint, payload, signal, uplink) => (async function* () {
        yield* await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? (async function* () {})(), peer, signal)
      })(),
    } }) } },
  }, ['registry', 'connection', 'gateway', 'remotes', 'slots', 'locale'].map(name => ({ name: 'cordis:' + name })))
  await expect.poll(() => client.remote.$host.home).toBe(directory)
  expect(client.get('slots')).toBeDefined()
  expect(client.get('locale')).toBeDefined()
  expect(client.get('remote.connectorAccounts')).toBeUndefined()
  client.loader.builtins.accounts = AccountClient
  const featureId = await client.loader.create({ name: 'cordis:accounts' })
  await client.loader.await()
  const feature = [...client.loader.entries()].find(entry => entry.id === featureId)
  if (feature?.fiber === undefined) throw new Error('Expected the exact feature Loader fiber')
  const featureFiber = feature.fiber
  await featureFiber.await()
  expect(errors).toEqual([])
  expect(client.get('remote.connectorAccounts') !== undefined, 'account namespace exists').toBe(true)
  expect(featureFiber.state).toBe(FiberState.ACTIVE)
  const browser = new BrowserAccounts(client, client.remote.connectorAccounts)
  onTestFinished(() => browser.dispose())
  await expect.poll(() => [...browser.state.getSnapshot().accounts.keys()]).toEqual(['fixture'])
  expect(starts).toEqual([])
  await expect(client.remote.connectorAccounts.start('fixture', 'connect')).resolves.toEqual({ ok: true, value: operation })
  await expect(client.remote.connectorAccounts.cancel('fixture', operation)).resolves.toMatchObject({ ok: true })
  expect(starts).toEqual(['connect'])
  expect(cancelled).toEqual([operation])
  await browser.dispose()
  const retainedStart = client.remote.connectorAccounts.start
  const disposal = featureFiber.dispose()
  client.loader.remove(featureId)
  await disposal
  expect(client.get('remote.connectorAccounts')).toBeUndefined()
  await expect(retainedStart('fixture', 'connect')).resolves.toMatchObject({ ok: false })
  expect(starts).toEqual(['connect'])
}, 30_000)
