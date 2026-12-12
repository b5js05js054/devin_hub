/** Probe follows the same saved-grant policy as a mounted OAuth server. */
import { Context } from '@deepseek-ai/cordis'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { McpClientHost } from '../src/host.ts'
import { publicLabels } from './discovery-labels.ts'

it('does not report an anonymous probe successful when OAuth is configured without a grant', async () => {
  const ctx = new Context()
  const endpoint = await publicLabels(1)
  const root = await mkdtemp(join(tmpdir(), 'dsh-probe-oauth-'))
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Credentials, { dshHome: root, watch: false })
  const host = new McpClientHost(ctx)
  const config = host.validate({ serverName: 'private', transport: 'streamable-http', url: endpoint.url, oauth: { credentialKey: 'mcp-client/private' } }, ['fixture'])
  const result = await host.probe(config)
  expect(result).toMatchObject({ ok: false, stage: 'connect', closeConfirmed: true })
  expect(result.ok ? '' : result.message).toContain('authorization')
})
