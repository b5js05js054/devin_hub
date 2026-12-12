/** Anonymous application entry and Remote credentials through the real Loader and static frontend. */
import { Context, FiberState } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Frontend from '@deepseek-ai/dsh-host-frontend-static'
import * as Desktop from '@deepseek-ai/dsh-host-authentication-desktop'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { request as sendHttp } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'

async function host(authentication: 'external' | 'token' = 'external') {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-remote-root-loader-'))
  const ctx = new Context()
  const warnings: string[] = []
  ctx.logger.exporter({ levels: { default: 3 }, export(message) {
    if (message.type === 'warn' || message.type === 'error') warnings.push(message.args.map((value: unknown) => value instanceof Error ? value.stack ?? value.message : String(value)).join(' '))
  } })
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  ctx.on('webserver/index-inject', rows => { rows.push({ kind: 'script', placement: 'head', text: 'window.PRIVATE_BOOT_DATA = true' }) })
  const index = join(directory, 'index.html')
  await writeFile(index, '<!doctype html><html><head></head><body>PRIVATE_APPLICATION</body></html>')
  const config = join(directory, 'cordis.yml')
  const source = await readFile(new URL('./fixtures/root-cordis.yml', import.meta.url), 'utf8')
  await writeFile(config, source.replace('CREDENTIAL_FILE', JSON.stringify(join(directory, 'credentials.yml')))
    .replace('AUTH_MODE', authentication).replace('INDEX_FILE', JSON.stringify(index)))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, 'credentials-local': LocalCredentials, webserver: WebServer, connection: Connection,
    desktop: Desktop, frontend: Frontend, 'remote-connection': await import('../src/index.ts') })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) {
    await entry.fiber?.await()
    expect(entry.fiber?.state, `${entry.options.name}\n${warnings.join('\n')}`).toBe(FiberState.ACTIVE)
  }
  const send = (path = '/', method = 'GET', cookie?: string, body?: string) => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const request = sendHttp({ hostname: '127.0.0.1', port: ctx.webServer.port, path, method,
      headers: { host: 'remote.invalid', ...(cookie === undefined ? {} : { cookie }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) } }, response => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.once('error', reject)
      response.once('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString() }))
    })
    request.once('error', reject)
    request.end(body)
  })
  const desktopCookie = 'dsh-desktop-session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  return { ctx, send, desktopCookie, warnings }
}

it('offers anonymous owner-approved pairing without exposing the private application or enabling a general token in external mode', async () => {
  const { ctx, send, desktopCookie, warnings } = await host()
  expect(ctx.get('authenticationToken')).toBeUndefined()
  const anonymous = await send()
  expect(anonymous.status, warnings.join('\n')).toBe(401)
  expect(anonymous.headers['content-type']).toBe('text/html; charset=utf-8')
  expect(anonymous.headers['cache-control']).toBe('no-store')
  expect(anonymous.body).toContain('Request access')
  expect(anonymous.body).not.toContain('PRIVATE_APPLICATION')
  expect(anonymous.body).not.toContain('PRIVATE_BOOT_DATA')
  expect(anonymous.body).not.toContain('name="token"')
  const head = await send('/', 'HEAD')
  expect(head.status).toBe(401)
  expect(head.body).toBe('')
  const application = await send('/', 'GET', desktopCookie)
  expect(application.status).toBe(200)
  expect(application.body).toContain('PRIVATE_APPLICATION')
  expect(application.body).toContain('PRIVATE_BOOT_DATA')
  await [...ctx.loader.entries()].find(entry => entry.options.id === 'remote')?.fiber?.dispose()
  const withdrawn = await send()
  expect(withdrawn.status).toBe(401)
  expect(withdrawn.body).not.toContain('Request access')
})

it('keeps reusable Token exchange separate and serves explicit QR mode even to an authenticated owner', async () => {
  const { ctx, send, warnings } = await host('token')
  const launch = new URL(ctx.connection.authenticatedUrl('http://remote.invalid/'))
  const login = await send(launch.pathname + launch.search)
  expect(login.status, warnings.join('\n')).toBe(303)
  const cookie = login.headers['set-cookie']?.[0]?.split(';', 1)[0]
  expect(cookie).toBeDefined()
  expect((await send('/', 'GET', cookie)).body).toContain('PRIVATE_APPLICATION')
  const qr = await send('/?login=qr', 'GET', cookie)
  expect(qr.status).toBe(200)
  expect(qr.body).not.toContain('PRIVATE_APPLICATION')
  expect(qr.body).toContain('Request access')
  const anonymous = await send()
  expect(anonymous.body).toContain('name="token"')
  expect(anonymous.body).not.toContain(launch.search)
})
