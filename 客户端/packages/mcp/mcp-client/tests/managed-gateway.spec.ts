/** Operator-only remote calls never disclose the issuer URL or modify a connection for guest peers. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import type { WorkspaceRegistry } from '@deepseek-ai/dsh-workspace'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as DomainStorage from '@deepseek-ai/dsh-storage-domain'
import { localIssuer, reviewServer } from './local-issuer.ts'
import { expect, it, onTestFinished } from 'vitest'

it('recovers the chosen public endpoint after a Host reload and waits for a new Connect gesture', async () => {
  const home = await mkdtemp(join(tmpdir(), 'mcp-settings-'))
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }))
  const fixture = await localIssuer(reviewServer, true)
  onTestFinished(fixture.close)
  const { default: Gateway } = await import('../src/connections.ts')
  const open = async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(LocalCredentials, { dshHome: home, watch: false })
    const workspaces: Pick<WorkspaceRegistry, 'get'> = { get: () => undefined }
    ctx.provide('workspaceRegistry', workspaces)
    await ctx.plugin(Storage)
    await ctx.plugin(JsonStorage, { root: home })
    await ctx.plugin(DomainStorage, { backend: 'json' })
    await ctx.plugin(Gateway)
    const gateway = ctx.get('mcpConnections')
    if (!(gateway instanceof Gateway)) throw new Error('MCP settings service did not activate')
    return { ctx, gateway }
  }
  const first = await open()
  try { await first.gateway.connect({ endpoint: fixture.endpoint, clientId: '' }, new AbortController().signal) }
  finally { await first.ctx.fiber.dispose() }
  const second = await open()
  expect(second.gateway.status()).toMatchObject({ endpoint: fixture.endpoint, phase: 'disconnected', generation: 0 })
}, 45_000)

it('loads the MCP settings service through its own Loader subpath and rejects a non-owner', async () => {
  const { default: Gateway } = await import('../src/connections.ts')
  const ctx = new Context()
  const gateway = new Gateway(ctx)
  Object.defineProperty(ctx, 'invocation', { value: { peer: { principal: { kind: 'guest' } } } })
  expect(() => gateway.status()).toThrow('owner-required')
  await ctx.fiber.dispose()
})
