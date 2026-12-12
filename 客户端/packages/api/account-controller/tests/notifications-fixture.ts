/** Real account Host composition; only the two remote HTTP origins are test-owned. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Agents from '@deepseek-ai/dsh-agent'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Authorization from '@deepseek-ai/dsh-authorization'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import PlatformAccount from '@deepseek-ai/dsh-deepseek-account-platform'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { onTestFinished } from 'vitest'
import AccountController from '../src/index.ts'

interface RecordedRequest {
  readonly origin: 'platform' | 'harness'
  readonly method: string | undefined
  readonly url: string
  readonly headers: IncomingMessage['headers']
  readonly body: string
}

/** Boot the shipping provider and controller through Include/Loader, with no login or cloud traffic.
 * @param options - isolated request deadline; absent uses the provider default.
 * @returns Host, explicit owner Peer, and controls for the external HTTP responses.
 */
export async function bootNotificationsHost(options: { readonly requestTimeoutMs?: number } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'account-notifications-'))
  const host = new Context()
  const requests: RecordedRequest[] = []
  const servers: ReturnType<typeof createServer>[] = []
  const holds = new Map<string, {
    entered: PromiseWithResolvers<undefined>
    closed: PromiseWithResolvers<undefined>
    release: PromiseWithResolvers<undefined>
  }>()
  const key = credentialKey('deepseek-account-platform', 'default')
  onTestFinished(async () => {
    for (const hold of holds.values()) hold.release.resolve(undefined)
    try { await host.fiber.dispose() } finally {
      try {
        await Promise.all(servers.map(server => new Promise<void>((resolve, reject) => {
          server.close((error) => { if (error === undefined) resolve(); else reject(error) })
          server.closeAllConnections()
        })))
      } finally {
        // directory is this fixture's mkdtemp acquisition, never a caller-supplied path.
        await rm(directory, { recursive: true, force: true })
      }
    }
  })
  const notification = {
    id: 'notice /?中文', created_at: '2026-12-01T12:00:00Z', display_until: null,
    title: 'Account news', body: 'Server-authored plain text',
    actions: [{ label: 'Account', style: 'primary', target: { type: 'app_route', name: 'account' } },
      { label: 'Dismiss', style: 'secondary', target: { type: 'dismiss' } }],
    data: { campaign: 'harness', nested: [1, null, true] },
  }
  const envelope = (value: unknown) => ({ code: 0, data: { biz_code: 0, biz_data: value } })
  const platformResponses = new Map<string, { status: number; body: unknown }>()
  const responses = new Map<string, { status: number; body: unknown }>([
    ['/api/v0/users/notifications/list', { status: 200, body: envelope({ next_poll_after: 37, notifications: [notification] }) }],
    ['/api/v0/users/notifications/content', { status: 200, body: envelope(notification) }],
    ['/api/v0/users/notifications/events', { status: 200, body: envelope({ acked: false }) }],
  ])
  const listen = async (origin: RecordedRequest['origin']): Promise<string> => {
    const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      const url = req.url ?? '/'
      requests.push({ origin, method: req.method, url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      res.setHeader('content-type', 'application/json')
      if (origin === 'platform' && url === '/auth-api/v0/users/logout') {
        res.end(JSON.stringify(envelope(null)))
        return
      }
      const path = new URL(url, 'http://fixture.invalid').pathname
      const hold = origin === 'harness' ? holds.get(path) : undefined
      if (hold !== undefined) {
        holds.delete(path)
        res.once('close', () => { hold.closed.resolve(undefined); hold.release.resolve(undefined) })
        hold.entered.resolve(undefined)
        await hold.release.promise
        if (res.destroyed) return
      }
      const response = (origin === 'harness' ? responses : platformResponses).get(path)
      if (response === undefined) { res.writeHead(404).end('{}'); return }
      res.writeHead(response.status).end(JSON.stringify(response.body))
    }
    const server = createServer((req, res) => {
      void handle(req, res).catch((error: unknown) => { res.destroy(error instanceof Error ? error : undefined) })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    servers.push(server)
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Notification fixture has no HTTP port')
    return `http://127.0.0.1:${address.port}`
  }
  const platformOrigin = await listen('platform')
  const harnessOrigin = await listen('harness')
  host.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  await host.plugin(Loader)
  Object.assign(host.loader.builtins, { include: Include, credentials: Credentials, authorization: Authorization,
    platform: PlatformAccount, account: AccountController, agents: Agents, typert: Typert, access: RemoteAccess,
    gateway: Gateway, connection: Connection })
  const path = join(directory, 'cordis.yml')
  await writeFile(path, JSON.stringify([
    { name: 'cordis:account', id: 'account' },
    { name: 'cordis:platform', id: 'platform', config: { platformOrigin, harnessOrigin, allowLoopbackHttp: true, desktopPlatform: null,
      requestHeaders: { 'x-deployment': 'fixture', Cookie: 'base=one; shared=base' },
      accountRequestHeaders: { Cookie: 'shared=account; detail=two' }, ...options } },
    { name: 'cordis:authorization' },
    { name: 'cordis:gateway', config: {} },
    { name: 'cordis:access' },
    { name: 'cordis:typert' },
    { name: 'cordis:connection', config: { authentication: 'external' } },
    { name: 'cordis:agents' },
    { name: 'cordis:credentials', config: { path: join(directory, 'credentials.yml'), watch: false } },
  ]))
  await host.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await host.loader.await()
  const ownerPeer = host.connection.createPeer({ principal: { kind: 'owner' } })
  const entry = (id: string) => {
    const row = [...host.loader.entries()].find(value => value.options.id === id)
    if (row?.fiber === undefined) throw new Error(`Notification Host entry ${id} is inactive`)
    return row.fiber
  }
  return { host, ownerPeer, platformOrigin, harnessOrigin, key, requests, entry, credentialsPath: join(directory, 'credentials.yml'),
    grant: (token = 'fixture-notification-grant') => host.credentials.modifyRecord(key, () => Promise.resolve({
      kind: 'grant', payload: { version: 1, token, issuer: platformOrigin },
    })),
    invoke: (method: string, args: Readonly<Record<string, unknown>> = {}) =>
      host.typertGateway.invoke({ namespace: 'account', method, args, peer: ownerPeer }),
    setList: (value: unknown) => { responses.set('/api/v0/users/notifications/list', { status: 200, body: envelope(value) }) },
    setContent: (value: unknown) => { responses.set('/api/v0/users/notifications/content', { status: 200, body: envelope(value) }) },
    setEvent: (value: unknown) => { responses.set('/api/v0/users/notifications/events', { status: 200, body: envelope(value) }) },
    setResponse: (path: string, body: unknown, status = 200) => { responses.set(path, { status, body }) },
    setPlatformResponse: (path: string, body: unknown, status = 200) => { platformResponses.set(path, { status, body }) },
    holdNext: (path: string) => {
      const hold = { entered: Promise.withResolvers<undefined>(), closed: Promise.withResolvers<undefined>(),
        release: Promise.withResolvers<undefined>() }
      holds.set(path, hold)
      return { entered: hold.entered.promise, closed: hold.closed.promise, release: () => { hold.release.resolve(undefined) } }
    },
  }
}
