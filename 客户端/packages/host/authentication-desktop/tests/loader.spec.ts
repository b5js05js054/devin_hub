/** Private Desktop admission never implies general Host token authentication. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'

it('admits only the private Desktop cookie in external mode and withdraws it on unload', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-desktop-auth-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  const config = join(directory, 'cordis.yml')
  await copyFile(new URL('./fixtures/cordis.yml', import.meta.url), config)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.connection = Connection
  ctx.loader.builtins.desktop = await import('../src/index.ts')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const connection = ctx.get('connection')
  expect(connection, 'external mode must start without a credential store').toBeDefined()
  if (connection === undefined) throw new Error('Connection did not activate')
  const request = { headers: { host: '127.0.0.1:3080', cookie: 'dsh-desktop-session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } }
  const admission = connection.admit(request)
  expect(admission).toHaveProperty('peer')
  if ('rejection' in admission) throw new Error('Private Desktop credential refused')
  expect(admission.peer.principal).toEqual({ kind: 'owner' })
  expect(admission.purpose).toBe('browser')
  expect(connection.admit({ headers: { host: 'attacker.invalid', cookie: request.headers.cookie } })).toEqual({ rejection: 403 })
  expect(connection.admit({ headers: { host: '127.0.0.1:3080', cookie: `${request.headers.cookie}; ${request.headers.cookie}` } })).toEqual({ rejection: 401 })
  expect(connection.admit({ headers: { host: '127.0.0.1:3080', authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } })).toEqual({ rejection: 401 })
  expect(() => connection.authenticatedUrl('http://127.0.0.1:3080/')).toThrow('token')
  expect(ctx.get('credentials')).toBeUndefined()
  await [...ctx.loader.entries()].find(entry => entry.options.id === 'desktop')?.fiber?.dispose()
  expect(admission.peer.signal.aborted).toBe(true)
  expect(connection.admit(request)).toEqual({ rejection: 401 })
})
