/** Explicit OAuth uses real Host authorization and credentials; only the external issuer is loopback. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Authorization from '@deepseek-ai/dsh-authorization'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import Manager from '../src/index.ts'
import { localIssuer } from './oauth-issuer.ts'

it('commits explicit authorization before reconnecting the managed OAuth server', async () => {
  const issuer = await localIssuer()
  const root = await mkdtemp(join(tmpdir(), 'dsh-managed-oauth-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await issuer.close(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(Credentials, { dshHome: root, watch: false })
  await ctx.plugin(Authorization)
  await ctx.plugin(WebServer, { port: 0, host: '127.0.0.1' })
  await ctx.plugin(Manager, { servers: { oauth: { transport: 'streamable-http', url: issuer.endpoint,
    oauth: { credentialKey: 'mcp-client/oauth', clientId: 'local-client' }, toolLoading: 'eager', reconnect: { enabled: false } } } })
  const manager = ctx.mcpManager
  expect(typeof manager.startAuthorization, 'manager exposes explicit consent').toBe('function')
  await manager.startAuthorization('oauth')
  await expect.poll(() => manager.list()[0]?.authorization?.phase).toBe('waiting-browser')
  const view = manager.list()[0]!.authorization!
  const again = await manager.startAuthorization('oauth')
  expect(again.id).toBe(view.id)
  const invalid = new URL(view.authorizationUrl!)
  const malformed = new URL(invalid.searchParams.get('redirect_uri')!)
  malformed.searchParams.set('state', 'wrong')
  malformed.searchParams.set('code', 'invalid')
  expect((await fetch(malformed)).status).toBe(400)
  expect(issuer.grants.exchange).toBe(0)
  const consent = await fetch(view.authorizationUrl!, { redirect: 'manual' })
  const callback = consent.headers.get('location')!
  expect((await fetch(callback)).status).toBe(200)
  await expect.poll(() => manager.list()[0]?.status.state).toBe('connected')
  expect(ctx.tools.schemas().map(tool => tool.name)).toContain('mcp__oauth__ping')
  await manager.signOut('oauth')
  expect(ctx.tools.schemas()).toEqual([])
  const cancelled = await manager.startAuthorization('oauth')
  await expect.poll(() => manager.list()[0]?.authorization?.phase).toBe('waiting-browser')
  await manager.cancelAuthorization('oauth', cancelled.id)
  expect(manager.list()[0]?.authorization?.phase).toBe('cancelled')
  expect(issuer.grants.exchange).toBe(1)
  expect(ctx.tools.schemas()).toEqual([])
})
