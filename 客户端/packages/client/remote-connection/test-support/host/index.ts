/** Real Loader, Connection, and Gateway activation kept inside the Host compiler face. */
import { writeFile } from 'node:fs/promises'
import { request as sendHttp } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as HostConnection from '@deepseek-ai/dsh-client-connection'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { validateTypertManifest } from '@deepseek-ai/dsh-typert-loader'
import HostGateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import HostRemoteConnection from '@deepseek-ai/dsh-client-remote-connection'
import type { PairingHttpResponse, RemoteHostOptions, RemoteHostTransport } from './types.ts'

/**
 * Boot the real Host and retain its services and owner peer privately.
 * @param directory - caller-owned temporary directory for config and credentials.
 * @param options - deployment choices for this activation.
 * @returns physical transports and descriptor data; callers dispose before removing the directory.
 */
export async function bootRemoteHost(directory: string, options: RemoteHostOptions = {}): Promise<RemoteHostTransport> {
  const host = new Context()
  try {
    host.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
    await host.plugin(Loader)
    Object.assign(host.loader.builtins, { include: Include, credentials: Credentials, server: WebServer,
      connection: HostConnection, typert: Typert, access: RemoteAccess, gateway: HostGateway, remote: HostRemoteConnection })
    const hostConfig = join(directory, 'host.cordis.yml')
    await writeFile(hostConfig, JSON.stringify([
      { name: 'cordis:remote', id: 'remote-host', config: {
        publicUrl: options.trusted === false ? 'http://untrusted.invalid/' : 'http://remote.invalid/',
        pollIntervalMs: 20, ticketLifetimeMs: options.ticketLifetimeMs ?? 120_000,
        pairing: { requestIntervalMs: 1, pollIntervalMs: 20 },
      } },
      { name: 'cordis:gateway', config: {} },
      { name: 'cordis:access' },
      { name: 'cordis:typert' },
      { name: 'cordis:connection', config: { trustedHosts: ['remote.invalid'],
        ...options.token === false ? { authentication: 'external' } : {} } },
      { name: 'cordis:server', config: { host: '127.0.0.1', port: 0 } },
      { name: 'cordis:credentials', config: { path: join(directory, 'credentials.yml'), watch: false } },
    ]))
    await host.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(hostConfig).href } })
    await host.loader.await()
    const generated = await import('@deepseek-ai/dsh-client-remote-connection/typert')
    host.typert.register(validateTypertManifest('@deepseek-ai/dsh-client-remote-connection', generated.TYPERT))
    let ownerCookie: string | undefined
    if (options.token !== false) {
      const launch = new URL(host.connection.authenticatedUrl('http://remote.invalid/'))
      host.connection.authorizeIndex({ method: 'GET', url: launch.pathname + launch.search, headers: { host: launch.host } }, {
        writeHead(_status, headers) { ownerCookie = headers?.['set-cookie']?.split(';', 1)[0] }, end() {},
      })
      if (ownerCookie === undefined) throw new Error('Owner authentication did not exchange its launch token')
    }
    const owner = host.connection.createPeer({ principal: { kind: 'owner' } })
    const shared = host.connection.createSharedFetchHandler('/api')
    return {
      statusDescriptorMode: host.typert.local.get('remoteConnection/status')?.result.mode,
      fetch(input: string | URL, init: RequestInit): Promise<Response> {
        const headers = new Headers(init.headers)
        headers.set('host', 'remote.invalid')
        if (ownerCookie !== undefined) headers.set('cookie', ownerCookie)
        const request = new Request(new URL(String(input), 'http://remote.invalid/'), { ...init, headers })
        if (ownerCookie !== undefined) {
          const admission = host.connection.admit(request)
          if ('rejection' in admission) return Promise.resolve(new Response(null, { status: admission.rejection }))
          return shared.fetch(request, admission.peer)
        }
        return shared.fetch(request, owner)
      },
      async *openStream(endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>): AsyncIterable<unknown> {
        yield* await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), owner, signal)
      },
      send(path: string, body: string, type = 'application/json'): Promise<PairingHttpResponse> {
        return new Promise((resolve, reject) => {
          const request = sendHttp({ hostname: '127.0.0.1', port: host.webServer.port, path, method: 'POST',
            headers: { host: 'remote.invalid', 'content-type': type } }, (response) => {
            const chunks: Buffer[] = []
            response.on('data', (chunk: Buffer) => { chunks.push(chunk) })
            response.on('end', () => { resolve({ status: response.statusCode ?? 0,
              cookie: response.headers['set-cookie']?.[0]?.split(';', 1)[0], body: Buffer.concat(chunks).toString() }) })
          })
          request.on('error', reject)
          request.end(body)
        })
      },
      async dispose(): Promise<void> { await host.fiber.dispose() },
    }
  } catch (error) {
    await host.fiber.dispose()
    throw error
  }
}

async function* empty(): AsyncIterable<never> {}
