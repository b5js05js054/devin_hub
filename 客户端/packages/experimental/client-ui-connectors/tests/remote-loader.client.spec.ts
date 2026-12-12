/** The optional connector Client supplies MCP management without a central business mount. */
import { createServer } from 'node:http'
import { once } from 'node:events'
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
import { initProfile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import { TYPERT as managerTypes } from '@deepseek-ai/dsh-mcp-manager/typert'
import type {} from '@deepseek-ai/dsh-mcp-manager/remote'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { TYPERT as pluginTypes } from '@deepseek-ai/dsh-plugin-manager/typert'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Registry from '@deepseek-ai/dsh-typert-registry'
import { TYPERT as connectorTypes } from '@deepseek-ai/dsh-experimental-client-ui-connectors/typert'
import { expect, it, onTestFinished } from 'vitest'
import Connectors from '../src/index.ts'
import * as ConnectorClient from '../src/client/index.ts'
import { ConnectorsController } from '../src/client/controller.ts'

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

it('boots without a pre-mounted MCP namespace and runs restart and probe through the real Host Gateway', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-connectors-remote-'))
  const host = new Context()
  const client = new Context()
  const errors: string[] = []
  client.on('internal/error', (error) => { errors.push(error instanceof Error ? error.message : String(error)) })
  const requests: string[] = []
  const endpoint = createServer((request, response) => {
    requests.push(request.method ?? '')
    response.writeHead(503); response.end('External MCP fixture unavailable')
  })
  onTestFinished(async () => {
    try { await client.fiber.dispose() } finally {
      try { await host.fiber.dispose() } finally {
        endpoint.closeAllConnections()
        await new Promise<void>((resolve, reject) => {
          endpoint.close((error) => {
            if (error) reject(error)
            else resolve()
          })
        })
        await rm(directory, { recursive: true, force: true })
      }
    }
  })
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const address = endpoint.address()
  if (address === null || typeof address === 'string') throw new Error('Expected loopback MCP endpoint')
  const profileDir = join(directory, 'profile')
  initProfile(profileDir, [])
  const anchor = join(directory, 'package.json')
  await writeFile(anchor, JSON.stringify({ name: 'remote-loader-fixture', dependencies: {} }))
  const profile: ProfileContext = { name: 'fixture', dir: profileDir, patchPath: join(profileDir, 'cordis.patch.yml'),
    installAnchor: anchor, cwd: directory, home: directory, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  host.provide('profileContext', profile)
  await load(host, directory, 'host', { registry: Registry, gateway: Gateway, access: RemoteAccess,
    manager: Manager, plugins: PluginManager, connectors: Connectors, tools: Tools, prompt: Prompt,
    connection: { apply: (ctx) => { new HostConnectionService(ctx, []) } },
    descriptors: { inject: ['typert'], apply: (ctx) => {
      ctx.typert.register(managerTypes); ctx.typert.register(pluginTypes); ctx.typert.register(connectorTypes)
    } },
  }, [
    ...['registry', 'access', 'connection', 'gateway', 'prompt', 'tools', 'plugins', 'connectors', 'descriptors']
      .map(name => ({ name: 'cordis:' + name })),
    { name: 'cordis:manager', config: { servers: { sleeping: { transport: 'streamable-http',
      url: 'http://127.0.0.1:' + String(address.port) + '/mcp', enabled: false, reconnect: { enabled: false } } } } },
  ])
  expect(host.mcpManager.list()).toMatchObject([{ name: 'sleeping', status: { state: 'disabled' } }])
  const connection = host.connection
  const peer = connection.createPeer({ principal: { kind: 'owner' } })
  const dispatch = connection.createSharedFetchHandler('/api')
  host.effect(() => host.typertGateway.registerRemoteEvents(signal => (async function* () {
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve()
      else signal.addEventListener('abort', () => { resolve() }, { once: true })
    })
  })(), { home: directory }))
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
  expect((await client.remote.pluginManager.listBundles()).ok).toBe(true)
  expect(client.get('slots')).toBeDefined()
  expect(client.get('locale')).toBeDefined()
  expect(client.get('remote.mcpManager')).toBeUndefined()
  client.loader.builtins.connectors = ConnectorClient
  const featureId = await client.loader.create({ name: 'cordis:connectors' })
  await client.loader.await()
  const feature = [...client.loader.entries()].find(entry => entry.id === featureId)
  if (feature?.fiber === undefined) throw new Error('Expected the exact feature Loader fiber')
  const featureFiber = feature.fiber
  await featureFiber.await()
  expect(errors).toEqual([])
  expect(client.get('remote.mcpManager') !== undefined, 'MCP management namespace exists').toBe(true)
  expect(featureFiber.state).toBe(FiberState.ACTIVE)
  const controller = new ConnectorsController(client)
  onTestFinished(() => controller.dispose())
  expect(requests).toEqual([])
  expect(await controller.face().restart('sleeping')).toBe(true)
  expect(host.mcpManager.list()).toMatchObject([{ name: 'sleeping', status: { state: 'disabled' } }])
  expect(requests).toEqual([])
  expect(await controller.face().probe('sleeping')).toBe(false)
  expect(requests).not.toEqual([])
  const probe = controller.state.getSnapshot().probe
  expect(probe).toBeDefined()
  if (probe === undefined) throw new Error('MCP probe did not reach the connector observation')
  expect(JSON.parse(probe)).toMatchObject({ ok: false, stage: 'connect', closeConfirmed: true })
  await controller.dispose()
  const retainedRestart = client.remote.mcpManager.restart
  const disposal = featureFiber.dispose()
  client.loader.remove(featureId)
  await disposal
  expect(client.get('remote.mcpManager')).toBeUndefined()
  expect(client.get('remote.connectors')).toBeUndefined()
  await expect(retainedRestart('sleeping')).resolves.toMatchObject({ ok: false })
}, 30_000)
