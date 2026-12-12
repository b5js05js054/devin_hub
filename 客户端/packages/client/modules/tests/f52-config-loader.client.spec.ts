// @vitest-environment jsdom
/** Host file Loader graph replayed through the current Client platform and its production boot. */
import { Context, FiberState } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as modulesClient from '../src/client/index.ts'
import { ClientModuleRegistry } from '../src/index.ts'
import { bootClient } from '@deepseek-ai/dsh-client-web/src/boot-client.ts'
import { getStaticModules } from '@deepseek-ai/dsh-client-web/src/seed.ts'

const PACKAGE = '@deepseek-ai/f52-config-fixture'

/** Config-file loading remains real; only the external script transport is replaced by fixture bytes. */
async function hostFixture(): Promise<Context> {
  const host = new Context()
  onTestFinished(() => host.fiber.dispose())
  host.baseUrl = pathToFileURL(resolve('packages/client/modules/tests/fixtures/f52-config')).href + '/'
  await host.plugin(Loader)
  Object.assign(host.loader.builtins, { include: Include, 'client-modules': ClientModuleRegistry })
  host.loader.internal = undefined!
  const includeId = await host.loader.create({ name: 'cordis:include', config: { path: new URL('cordis.yml', host.baseUrl).href } })
  await host.loader.await()
  await host.loader.resolve(includeId).fiber?.await()
  const entries = [...host.loader.entries()].filter(entry => entry.options.id === 'settings')
  expect(entries).toHaveLength(1)
  expect(entries[0]!.fiber?.state).toBe(FiberState.ACTIVE)
  return host
}

it('boots only declared public volatile fields and never sends private or undeclared configuration', async () => {
  const host = await hostFixture()
  const graph = host.clientModules.graph()
  expect(graph.entries.find(row => row.id === PACKAGE)).toHaveProperty('config', {
    label: 'public-default', details: { visible: 'visible-default' },
  })
  const serialized = JSON.stringify(graph)
  for (const secret of ['owner-secret', 'default-secret', 'nested-default-secret', 'owner-label', 'not-approved', 'host-only']) {
    expect(serialized).not.toContain(secret)
  }

  const { client } = await clientFixture(graph)
  expect(document.querySelector('output[data-f52=config]')?.textContent).toBe('public-default:visible-default')
  await client.fiber.dispose()
  expect(document.querySelector('output[data-f52=config]')).toBeNull()
})

async function clientFixture(graph: modulesClient.WebBootGraph) {
  const queue: modulesClient.ClientBundleRegistration[] = []
  const target: modulesClient.ClientModuleLoaderTarget = {
    mode: 'queue', pendingQueue: queue,
    load: registration => { queue.push(registration) },
    create: options => modulesClient.createClientModuleSystem(target, { id: '@deepseek-ai/dsh-client-modules', exports: modulesClient }, options),
  }
  const source = await readFile(resolve('packages/client/modules/tests/fixtures/f52-config/client.js'), 'utf8')
  const modules = target.create({
    boot: graph, staticModules: getStaticModules(),
    loadBundle: async () => { runInNewContext(source, { window: { __ModuleLoader__: target }, document }) },
  })
  const client = new Context()
  onTestFinished(() => client.fiber.dispose())
  await bootClient({ ctx: client, modules, manifest: modules.manifest })
  return { client, modules }
}

it('delivers effective values only to owner over HTTP and updates the mounted DOM without replacing its activation', async () => {
  const host = await hostFixture()
  const server = createServer((request, response) => {
    const principal = request.headers.authorization === 'Bearer fixture-owner' ? { kind: 'owner' as const } : undefined
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(host.clientModules.graphForPrincipal(principal)))
  })
  onTestFinished(async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/graph`
  const readGraph = async (owner = false) => await (await fetch(url, { headers: owner ? { authorization: 'Bearer fixture-owner' } : {} })).json() as modulesClient.WebBootGraph
  const graph = await readGraph(true)
  expect(graph.entries.find(row => row.id === PACKAGE)?.config).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
  expect(JSON.stringify(await readGraph())).not.toContain('owner-label')
  const { client, modules } = await clientFixture(graph)
  const output = document.querySelector('output[data-f52=config]')!
  expect(output.textContent).toBe('owner-label:owner-visible')
  const entry = [...host.loader.entries()].find(entry => entry.options.id === 'settings')!
  const fiber = entry.fiber
  const changed = vi.fn()
  const stop = host.clientModules.onGraphChanged(changed)
  onTestFinished(stop)
  await entry.update({ config: { ...entry.options.config, label: 'updated-label', details: { visible: 'updated-visible', password: 'new-secret' } } })
  expect(entry.fiber).toBe(fiber)
  expect(changed).toHaveBeenCalledOnce()
  const next = await readGraph(true)
  expect(next.rev).not.toBe(graph.rev)
  await modules.entries.sync(next)
  expect(document.querySelector('output[data-f52=config]')).toBe(output)
  expect(output.textContent).toBe('updated-label:updated-visible')
  expect(JSON.stringify(next)).not.toContain('new-secret')
  await client.fiber.dispose()
  await entry.update({ config: { ...entry.options.config, label: 'after-disposal' } })
  expect(output.textContent).toBe('updated-label:updated-visible')
})
