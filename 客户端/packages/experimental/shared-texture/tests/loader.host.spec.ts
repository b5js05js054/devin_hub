/** Real Host Loader activation; only Main controls and the native hop are external substitutes. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { afterEach, expect, it } from 'vitest'
import type { SharedTexture } from '../src/index.ts'

interface MainTransport {
  request(request: { op: 'capabilities' } | { op: 'adapter-luid'; timeoutMs: number }, timeoutMs: number): Promise<unknown>
  onDisconnect(listener: () => void): () => void
}
const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

async function boot(desktop = true) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-texture-host-loader-'))
  disposers.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  disposers.push(() => ctx.fiber.dispose())
  const hopPath = join(root, 'hop.cjs'), journal = join(root, 'hop.jsonl')
  await writeFile(journal, '')
  await writeFile(hopPath, [
    "const { appendFileSync } = require('node:fs')",
    'const record = value => appendFileSync(' + JSON.stringify(journal) + ", JSON.stringify(value) + '\\n')",
    'let next = 0; const connections = []',
    'module.exports = {',
    "  connect(endpoint, onEvent) { const native = { id: ++next }; connections.push({ native, onEvent }); record({ event: 'connected', endpoint, id: native.id }); return { native, sink: { id: native.id } } },",
    "  close(native) { record({ event: 'closed', id: native.id }) },",
    "  disconnect() { connections.at(-1).onEvent({ type: 'disconnected' }) },",
    '}', '',
  ].join('\n'))
  const main: { capabilities: unknown; adapter: unknown; capabilityReply?: () => Promise<unknown> } = {
    capabilities: { supported: true, pid: 77, hop: { addon: hopPath }, ingress: { endpoint: 'test-native-ingress' } },
    adapter: '0:1234',
  }
  const listeners = new Set<() => void>()
  const transport: MainTransport = {
    async request(request) {
      if (request.op === 'capabilities') return main.capabilityReply === undefined ? main.capabilities : main.capabilityReply()
      return main.adapter
    },
    onDisconnect(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  const desktopEntry = {
    apply(scope: Context) {
      scope.provide('desktopTextureTransport', transport)
      scope.provide('desktopFrameReceiver', { path: join(root, 'absent-receiver.node') })
    },
  }
  const entry = await import('../src/index.ts')
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, desktop: desktopEntry, textures: entry })
  const config = join(root, 'cordis.yml')
  await writeFile(config, desktop ? '- name: cordis:desktop\n' : '[]\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  const entryId = await ctx.loader.create({ name: 'cordis:textures' })
  await ctx.loader.await()
  const textures = (): SharedTexture => {
    const service = ctx.get('sharedTexture')
    expect(service, 'the experimental Loader must provide its own Host subclass').toBeDefined()
    if (service === undefined) throw new Error('Experimental Host provider is missing')
    return service
  }
  const events = async (): Promise<unknown[]> => (await readFile(journal, 'utf8')).trim().split('\n').filter(Boolean).map((line): unknown => {
    const value: unknown = JSON.parse(line)
    return value
  })
  return { ctx, main, textures, entryId, listeners, events,
    disconnect: () => { for (const listener of [...listeners]) listener() },
    loseHop: () => { (createRequire(import.meta.url)(hopPath) as { disconnect(): void }).disconnect() },
  }
}

it('does not install a Host provider without the optional Desktop descriptor', async () => {
  const { ctx } = await boot(false)
  expect(ctx.get('sharedTexture')).toBeUndefined()
})

it('reports missing native payload without creating a sink or claiming native support', async () => {
  const { main, textures, events } = await boot()
  main.capabilities = { supported: false, reason: 'native-payload-unavailable', pid: 77 }
  const claim = textures().claim()
  expect(await claim.capabilities(2500)).toEqual({ supported: false, reason: 'native-payload-unavailable' })
  await expect(claim.nativeSink(2500)).rejects.toThrow('native-payload-unavailable')
  expect(await events()).toEqual([])
  claim.release()
})

it.each([
  { supported: 'yes', pid: 77 }, { supported: true, pid: 0 },
  { supported: true, pid: 77, hop: { addon: 'relative-hop.node' }, ingress: { endpoint: 'native' } },
  { supported: true, pid: 77, hop: { addon: '' } },
  { supported: true, pid: 77, ingress: { endpoint: '' } },
])('rejects invalid Main capability fields before any native connection: %j', async (value) => {
  const { main, textures, events } = await boot()
  main.capabilities = value
  await expect(textures().claim().capabilities(2500)).rejects.toThrow('Invalid Desktop shared-texture capabilities')
  expect(await events()).toEqual([])
})

it('shares the native connection and closes it exactly once when the exclusive claim ends', async () => {
  const { textures, events } = await boot()
  const service = textures(), claim = service.claim()
  expect(() => service.claim()).toThrow('already claimed')
  expect(await claim.capabilities(2500)).toEqual({ supported: true })
  const [first, second] = await Promise.all([claim.nativeSink(2500), claim.nativeSink(2500)])
  expect(second).toBe(first)
  expect(await claim.nativeSink(2500)).toBe(first)
  claim.release()
  claim.release()
  await expect(claim.capabilities(2500)).rejects.toThrow('released')
  await expect(claim.nativeSink(2500)).rejects.toThrow('released')
  const next = service.claim()
  expect(await next.nativeSink(2500)).not.toBe(first)
  next.release()
  expect(await events()).toEqual([
    { event: 'connected', endpoint: 'test-native-ingress', id: 1 }, { event: 'closed', id: 1 },
    { event: 'connected', endpoint: 'test-native-ingress', id: 2 }, { event: 'closed', id: 2 },
  ])
})

it('closes a lost native hop and opens a fresh sink instead of reusing the invalidated one', async () => {
  const { textures, events, loseHop } = await boot()
  const claim = textures().claim(), first = await claim.nativeSink(2500)
  loseHop()
  loseHop()
  expect(await claim.nativeSink(2500)).not.toBe(first)
  claim.release()
  expect(await events()).toEqual([
    { event: 'connected', endpoint: 'test-native-ingress', id: 1 }, { event: 'closed', id: 1 },
    { event: 'connected', endpoint: 'test-native-ingress', id: 2 }, { event: 'closed', id: 2 },
  ])
})

it('invalidates a cached sink when Main changes its addon or ingress', async () => {
  const { main, textures, events } = await boot()
  const claim = textures().claim(), first = await claim.nativeSink(2500)
  const capability = main.capabilities as { supported: boolean; pid: number; hop: { addon: string }; ingress: { endpoint: string } }
  main.capabilities = { ...capability, ingress: { endpoint: 'replacement-ingress' } }
  expect(await claim.capabilities(2500)).toEqual({ supported: true })
  expect(await claim.nativeSink(2500)).not.toBe(first)
  claim.release()
  expect(await events()).toEqual([
    { event: 'connected', endpoint: 'test-native-ingress', id: 1 }, { event: 'closed', id: 1 },
    { event: 'connected', endpoint: 'replacement-ingress', id: 2 }, { event: 'closed', id: 2 },
  ])
})

it('cancels a released claim pending capabilities and never connects from a late reply', async () => {
  const { main, textures, events } = await boot()
  const reply = Promise.withResolvers<unknown>(), started = Promise.withResolvers<undefined>()
  main.capabilityReply = () => { started.resolve(undefined); return reply.promise }
  const claim = textures().claim()
  const pending = claim.nativeSink(2500)
  const rejected = expect(pending).rejects.toThrow('released')
  await started.promise
  claim.release()
  await rejected
  reply.resolve(main.capabilities)
  main.capabilityReply = undefined
  const replacement = textures().claim()
  await replacement.capabilities(2500)
  expect(await events()).toEqual([])
  replacement.release()
})

it('reclaims caller-scoped claims and removes the provider on Loader unload without closing the carrier', async () => {
  const { ctx, textures, entryId, listeners, events } = await boot()
  const service = textures()
  let stale: SharedTexture | undefined
  const owner = ctx.inject(['sharedTexture'], (scope) => { stale = scope.sharedTexture; scope.sharedTexture.claim() })
  await owner.await()
  expect(() => service.claim()).toThrow('already claimed')
  await owner.dispose()
  expect(() => stale!.claim()).toThrow()
  const claim = service.claim()
  await claim.nativeSink(2500)
  const removed = ctx.loader.resolve(entryId).fiber
  if (removed === undefined) throw new Error('Texture Loader entry has no fiber')
  ctx.loader.remove(entryId)
  // Loader await enumerates only retained entries, not the removed fiber's nested provider teardown.
  await removed.await()
  await ctx.loader.await()
  expect(ctx.get('sharedTexture')).toBeUndefined()
  expect(listeners.size).toBe(0)
  await expect(claim.nativeSink(2500)).rejects.toThrow()
  await ctx.loader.create({ name: 'cordis:textures' })
  await ctx.loader.await()
  const replacement = textures().claim()
  expect(await replacement.capabilities(2500)).toEqual({ supported: true })
  replacement.release()
  expect(await events()).toEqual([
    { event: 'connected', endpoint: 'test-native-ingress', id: 1 }, { event: 'closed', id: 1 },
  ])
})

it('invalidates a native sink when the app-owned carrier disconnects', async () => {
  const { textures, disconnect, events } = await boot()
  const service = textures(), claim = service.claim()
  await claim.nativeSink(2500)
  disconnect()
  disconnect()
  await expect(claim.capabilities(2500)).rejects.toThrow('disconnected')
  expect(() => service.claim()).toThrow('disconnected')
  expect(await events()).toEqual([
    { event: 'connected', endpoint: 'test-native-ingress', id: 1 }, { event: 'closed', id: 1 },
  ])
})

it.skipIf(process.platform !== 'win32')('validates Windows adapter replies and never opens a native sink for adapter discovery', async () => {
  const { main, textures, events } = await boot()
  const claim = textures().claim()
  expect(await claim.adapterLuid(2500)).toBe('0:1234')
  main.adapter = 'not-an-adapter'
  await expect(claim.adapterLuid(2500)).rejects.toThrow('Invalid Desktop shared-texture adapter')
  main.adapter = null
  expect(await claim.adapterLuid(2500)).toBeNull()
  expect(await events()).toEqual([])
  claim.release()
})
