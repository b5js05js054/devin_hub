/** Real file Loader, authenticated HTTP index, and per-connection graph delivery. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, FiberState } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { ClientModuleRegistry, type WebBootGraph } from '@deepseek-ai/dsh-client-modules'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as FrontendStatic from '@deepseek-ai/dsh-host-frontend-static'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { expect, it, onTestFinished } from 'vitest'
import type { PluginsEventFrame } from '../src/events.ts'
import * as Hmr from '../src/index.ts'
import FixtureAuthority from './fixtures/f52-carrier/authority.ts'

const PACKAGE = '@deepseek-ai/f52-config-fixture'
const HTML = '<head></head><body>f52-shell</body>'

async function composition(authentication: 'external' | 'token' = 'external') {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f52-carrier-'))
  const host = new Context()
  const warnings: string[] = []
  host.logger.exporter({ levels: { default: 3 }, export(message) {
    if (message.type !== 'warn' && message.type !== 'error') return
    warnings.push(message.args.map((value: unknown) => value instanceof Error ? value.stack ?? value.message : String(value)).join(' '))
  } })
  onTestFinished(async () => {
    await host.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const distIndex = join(root, 'index.html')
  await writeFile(distIndex, HTML)
  const settings = new URL('../../modules/tests/fixtures/f52-config/plugin.ts', import.meta.url).href
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    '- name: cordis:webserver',
    '  config: { host: 127.0.0.1, port: 0 }',
    ...(authentication === 'token' ? [
      '- name: cordis:credentials-local',
      `  config: { path: ${JSON.stringify(join(root, 'credentials.yml'))}, watch: false }`,
    ] : []),
    '- name: cordis:connection',
    `  config: { authentication: ${authentication} }`,
    ...(authentication === 'external' ? ['- id: authority', '  name: cordis:fixture-authority'] : []),
    '- id: settings',
    `  name: ${JSON.stringify(settings)}`,
    '  config:',
    '    label: owner-label',
    '    credentials: owner-secret',
    '    ordinary: host-only-override',
    '    details: { visible: owner-visible, password: owner-nested-secret, undeclared: owner-undeclared-secret }',
    '- name: cordis:client-modules',
    '- id: hmr',
    '  name: cordis:client-hmr',
    '  config: { pollIntervalMs: 60000 }',
    '- name: cordis:frontend-static',
    `  config: { distIndex: ${JSON.stringify(distIndex)} }`,
    '',
  ].join('\n'))
  host.baseUrl = pathToFileURL(root).href + '/'
  await host.plugin(Loader)
  Object.assign(host.loader.builtins, {
    include: Include, webserver: WebServer, connection: Connection,
    'fixture-authority': FixtureAuthority, 'client-modules': ClientModuleRegistry,
    'client-hmr': Hmr, 'frontend-static': FrontendStatic, 'credentials-local': LocalCredentials,
  })
  host.loader.internal = undefined!
  await host.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await host.loader.await()
  for (const entry of host.loader.entries()) {
    await entry.fiber?.await()
    expect(entry.fiber?.state, entry.options.name).toBe(FiberState.ACTIVE)
  }
  return { host, origin: host.webServer.getOrigin(), warnings }
}

function boot(html: string): WebBootGraph {
  const marker = 'globalThis["__DSH_BOOT__"] = '
  const start = html.indexOf(marker)
  expect(start, 'the real modules index injection must exist').toBeGreaterThanOrEqual(0)
  return JSON.parse(html.slice(start + marker.length, html.indexOf('</script>', start))) as WebBootGraph
}

function publicConfig(graph: WebBootGraph) {
  return graph.entries.find(row => row.id === PACKAGE)?.config
}

function credential(role: 'owner' | 'guest'): HeadersInit { return { authorization: `Bearer f52-${role}` } }

function excludesPrivate(graph: WebBootGraph): void {
  const text = JSON.stringify(graph)
  for (const value of ['owner-secret', 'owner-nested-secret', 'owner-undeclared-secret', 'default-secret', 'host-only-override']) {
    expect(text).not.toContain(value)
  }
}

/** Read actual SSE frames with a bounded request lifetime; no timer drives publication. */
async function events(origin: string, headers: HeadersInit) {
  const controller = new AbortController()
  onTestFinished(() => { controller.abort() })
  const response = await fetch(origin + Hmr.EVENTS_ENDPOINT, {
    headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
  })
  expect(response.status).toBe(200)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  onTestFinished(async () => {
    try { await reader.cancel() }
    catch (_closedStream) { /* The request abort or Host teardown may have already closed the stream. */ }
  })
  let pending = ''
  return {
    async next(): Promise<PluginsEventFrame | undefined> {
      for (;;) {
        const end = pending.indexOf('\n\n')
        if (end !== -1) {
          const block = pending.slice(0, end)
          pending = pending.slice(end + 2)
          const data = block.split('\n').find(line => line.startsWith('data: '))
          if (data !== undefined) return JSON.parse(data.slice(6)) as PluginsEventFrame
          continue
        }
        const chunk = await reader.read()
        if (chunk.done) return undefined
        pending += chunk.value
      }
    },
  }
}

async function nextGraph(stream: Awaited<ReturnType<typeof events>>): Promise<WebBootGraph> {
  const frame = await stream.next()
  if (frame?.type !== 'graph') throw new Error('expected a graph frame from the live HTTP stream')
  return frame.graph
}

it('projects each authenticated initial index without promoting guest or request-free boot payloads', async () => {
  const { host, origin, warnings } = await composition()
  const requestFacts: string[] = []
  host.on('webserver/index-inject', (_table, request) => {
    requestFacts.push(request === undefined ? 'request-free' : request.url ?? 'missing-url')
  })
  for (const path of ['/', '/index.html']) {
    const owner = await fetch(origin + path, { headers: credential('owner') })
    expect(owner.status, warnings.join('\n')).toBe(200)
    const graph = boot(await owner.text())
    expect(publicConfig(graph), `index injection requests: ${requestFacts.join(', ')}`).toEqual({
      label: 'owner-label', details: { visible: 'owner-visible' },
    })
    expect(owner.headers.get('cache-control')).toBe('no-store')
    excludesPrivate(graph)
    const guest = await fetch(origin + path, { headers: credential('guest') })
    expect(guest.status).toBe(200)
    const safe = boot(await guest.text())
    expect(publicConfig(safe)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
    expect(JSON.stringify(safe)).not.toContain('owner-label')
  }
  const denied = await fetch(origin + '/')
  expect(denied.status).toBe(401)
  expect(await denied.text()).not.toContain('__DSH_BOOT__')
  expect(publicConfig(boot(host.webServer.renderIndex(HTML)))).toEqual({
    label: 'public-default', details: { visible: 'visible-default' },
  })
  expect(host.webServer.collectIndexInjections().filter(row => row.kind === 'global' && row.name === '__DSH_BOOT__')).toHaveLength(1)
})

/** Exchange only real Host-issued cookies, never manufacture a signed credential. */
async function tokenCookies(host: Context, origin: string) {
  const exchange = async (url: string, status: number): Promise<string> => {
    const response = await fetch(url, { redirect: 'manual' })
    expect(response.status).toBe(status)
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    if (cookie === undefined) throw new Error('the Host token exchange did not return a cookie')
    return cookie
  }
  return {
    browser: await exchange(host.connection.authenticatedUrl(origin + '/'), 303),
    api: await exchange(host.connection.authenticatedUrl(origin + '/connect'), 302),
  }
}

it('keeps API-owner operator cookies out of index configuration while allowing the browser owner', async () => {
  const { host, origin } = await composition('token')
  const cookies = await tokenCookies(host, origin)
  host.effect(() => host.webServer.register({ kind: 'exact', path: '/f52-boot', handler: (request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(host.webServer.renderIndex(HTML, request))
  } }))
  for (const cookie of [cookies.api, undefined]) {
    const response = await fetch(origin + '/f52-boot', { headers: cookie === undefined ? {} : { cookie } })
    expect(response.status).toBe(200)
    const safe = boot(await response.text())
    expect(publicConfig(safe)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
    expect(JSON.stringify(safe)).not.toContain('owner-label')
  }
  const directBrowser = await fetch(origin + '/f52-boot', { headers: { cookie: cookies.browser } })
  expect(directBrowser.status).toBe(200)
  expect(publicConfig(boot(await directBrowser.text()))).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
  const denied = await fetch(origin + '/', { headers: { cookie: cookies.api }, redirect: 'manual' })
  expect(denied.status).toBe(401)
  expect(await denied.text()).not.toContain('owner-label')
  const browser = await fetch(origin + '/', { headers: { cookie: cookies.browser } })
  expect(browser.status).toBe(200)
  expect(publicConfig(boot(await browser.text()))).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
})

it('keeps API-owner operator SSE configuration at defaults without removing ordinary RPC authority', async () => {
  const { host, origin } = await composition('token')
  const cookies = await tokenCookies(host, origin)
  const probe = host.plugin({ inject: ['connection', 'webServer'], apply(ctx: Context) {
    ctx.connection.rpc.handle('/f52-purpose', async (_endpoint, _payload, _signal, peer) => ({
      ok: true, value: { principal: peer.principal.kind },
    }))
  } })
  await probe.await()
  const rpc = await fetch(origin + '/f52-purpose/check', { method: 'POST', headers: { cookie: cookies.api, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'f52-purpose', method: 'check', payload: null }) })
  expect(rpc.status).toBe(200)
  expect(await rpc.json()).toMatchObject({ result: { ok: true, value: { principal: 'owner' } } })
  const api = await events(origin, { cookie: cookies.api })
  const safe = await nextGraph(api)
  expect(publicConfig(safe)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect(JSON.stringify(safe)).not.toContain('owner-label')
  const browser = await events(origin, { cookie: cookies.browser })
  expect(publicConfig(await nextGraph(browser))).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
  const entry = [...host.loader.entries()].find(row => row.options.id === 'settings')!
  const activation = entry.fiber
  await entry.update({ config: {
    label: 'api-hidden-update', credentials: 'owner-secret', ordinary: 'host-only-override',
    details: { visible: 'updated-visible', password: 'updated-secret' },
  } })
  expect(entry.fiber).toBe(activation)
  const apiUpdate = await nextGraph(api)
  expect(publicConfig(apiUpdate)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect(JSON.stringify(apiUpdate)).not.toContain('api-hidden-update')
  expect(publicConfig(await nextGraph(browser))).toEqual({ label: 'api-hidden-update', details: { visible: 'updated-visible' } })
})

it('marks authenticated index responses as non-storable while keeping request-free rendering compatible', async () => {
  const { host, origin } = await composition()
  const response = await fetch(origin + '/', { headers: credential('owner') })
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(host.webServer.renderIndex(HTML)).toContain('f52-shell')
})

it('isolates live owner and guest SSE projections and clears a revoked owner before closing', async () => {
  const { host, origin } = await composition()
  const owner = await events(origin, credential('owner'))
  const guest = await events(origin, credential('guest'))
  const initial = await nextGraph(owner)
  expect(publicConfig(initial)).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
  expect(publicConfig(await nextGraph(guest))).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  const entry = [...host.loader.entries()].find(row => row.options.id === 'settings')!
  const activation = entry.fiber
  await entry.update({ config: {
    label: 'changed-owner', credentials: 'owner-secret', ordinary: 'host-only-override',
    details: { visible: 'changed-visible', password: 'changed-secret' },
  } })
  expect(entry.fiber).toBe(activation)
  const changed = await nextGraph(owner)
  expect(publicConfig(changed)).toEqual({ label: 'changed-owner', details: { visible: 'changed-visible' } })
  expect(changed.rev).not.toBe(initial.rev)
  expect(changed.entries.find(row => row.id === PACKAGE)?.rev).toBe(initial.entries.find(row => row.id === PACKAGE)?.rev)
  expect(JSON.stringify(changed)).not.toContain('changed-secret')
  const safe = await nextGraph(guest)
  expect(publicConfig(safe)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect(JSON.stringify(safe)).not.toContain('changed-owner')
  await host.f52Authority.revoke()
  expect(publicConfig(await nextGraph(owner))).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect(await owner.next()).toBeUndefined()
  await entry.update({ config: { label: 'after-revocation', details: { visible: 'changed-visible', password: 'changed-secret' } } })
  expect(JSON.stringify(await nextGraph(guest))).not.toContain('after-revocation')
  const refused = await fetch(origin + Hmr.EVENTS_ENDPOINT, { headers: credential('owner') })
  expect(refused.status).toBe(401)
})

it('rechecks credential validity before sending an update even while the admitted Peer remains live', async () => {
  const { host, origin } = await composition()
  const owner = await events(origin, credential('owner'))
  expect(publicConfig(await nextGraph(owner))).toEqual({ label: 'owner-label', details: { visible: 'owner-visible' } })
  host.f52Authority.expire()
  const entry = [...host.loader.entries()].find(row => row.options.id === 'settings')!
  await entry.update({ config: { label: 'must-not-leak', details: { visible: 'owner-visible', password: 'owner-nested-secret' } } })
  const cleared = await nextGraph(owner)
  expect(JSON.stringify(cleared)).not.toContain('must-not-leak')
  expect(publicConfig(cleared)).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect(await owner.next()).toBeUndefined()
})

it('returns safe initial values and removes the SSE route when HMR is disabled', async () => {
  const { host, origin } = await composition()
  const entry = [...host.loader.entries()].find(row => row.options.id === 'hmr')!
  await entry.update({ disabled: true })
  const response = await fetch(origin + '/', { headers: credential('owner') })
  expect(response.status).toBe(200)
  expect(publicConfig(boot(await response.text()))).toEqual({ label: 'public-default', details: { visible: 'visible-default' } })
  expect((await fetch(origin + Hmr.EVENTS_ENDPOINT, { headers: credential('owner') })).status).toBe(404)
})

it('refuses anonymous and untrusted SSE requests before any graph is written', async () => {
  const { origin } = await composition()
  for (const [headers, status] of [
    [{}, 401],
    [{ authorization: 'Bearer f52-owner', origin: 'https://untrusted.invalid' }, 403],
  ] as const) {
    const response = await fetch(origin + Hmr.EVENTS_ENDPOINT, { headers, signal: AbortSignal.timeout(5000) })
    expect(response.status).toBe(status)
    expect(await response.text()).not.toContain('owner-label')
  }
})
