/** General token admission composed separately from Connection and Desktop authentication. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import Token from '../src/index.ts'

it('uses one explicit general token owner and cannot accept a Desktop secret as a launch token', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-token-loader-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  const path = join(directory, 'cordis.yml')
  await writeFile(path, [
    '- name: cordis:credentials', '  config:', `    path: ${JSON.stringify(join(directory, 'credentials.yml'))}`, '    watch: false',
    '- name: cordis:connection', '  config:', '    authentication: external', '- id: token', '  name: cordis:token', '',
  ].join('\n'))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, credentials: LocalCredentials, connection: Connection, token: Token })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  const token = ctx.get('authenticationToken')
  expect(token).toBeDefined()
  const launch = new URL(ctx.connection.authenticatedUrl('http://127.0.0.1:3080/'))
  let cookie: string | undefined, status = 0
  const response = { writeHead(code: number, headers?: Readonly<Record<string, string>>) { status = code; cookie = headers?.['set-cookie']?.split(';', 1)[0] }, end() {} }
  ctx.connection.authorizeIndex({ method: 'GET', url: '/?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', headers: { host: launch.host } }, response)
  expect(status).toBe(401)
  ctx.connection.authorizeIndex({ method: 'GET', url: launch.pathname + launch.search, headers: { host: launch.host } }, response)
  expect(status).toBe(303)
  expect(cookie).toBeDefined()
  expect(ctx.connection.admit({ headers: { host: launch.host, cookie } })).toMatchObject({ purpose: 'browser' })
  const browserCookie = cookie
  launch.pathname = '/connect'
  ctx.connection.authorizeConnect({ method: 'GET', url: launch.pathname + launch.search, headers: { host: launch.host } }, response)
  expect(status).toBe(302)
  const api = ctx.connection.admit({ headers: { host: launch.host, cookie } })
  if ('rejection' in api) throw new Error('API credential was refused')
  expect(api.purpose).toBe('api')
  expect(api.peer.principal).toEqual({ kind: 'owner' })
  const claimed = ctx.connection.admitConnection({ headers: { host: launch.host, cookie } })
  if ('rejection' in claimed) throw new Error('API socket admission was refused')
  expect(claimed.purpose).toBe('api')
  await claimed.release()
  cookie = browserCookie
  const peer = ctx.connection.browserPeer
  expect(peer).toBe(token?.browserPeer)
  await [...ctx.loader.entries()].find(entry => entry.options.id === 'token')?.fiber?.dispose()
  expect(peer.signal.aborted).toBe(true)
  expect(ctx.connection.admit({ headers: { host: launch.host, cookie } })).toEqual({ rejection: 401 })
})
