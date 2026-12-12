/** Credential changes wake a mounted MCP entry without a full plugin reload. */
import { Context } from '@deepseek-ai/cordis'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Tools from '@deepseek-ai/dsh-tools'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { McpClientHost } from '../src/host.ts'
import { publicLabels } from './discovery-labels.ts'

it('connects a waiting server when its missing referenced credential becomes available', async () => {
  const ctx = new Context()
  const endpoint = await publicLabels(1)
  const root = await mkdtemp(join(tmpdir(), 'dsh-credential-reload-'))
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Prompt)
  await ctx.plugin(Tools)
  await ctx.plugin(Credentials, { dshHome: root, watch: false })
  const host = new McpClientHost(ctx)
  const instance = host.mount(host.validate({ serverName: 'secret', transport: 'streamable-http', url: endpoint.url,
    headers: { 'X-Token': '${credential:MCP_TEST_RELOAD}' }, expandTemplates: true, toolLoading: 'eager', reconnect: { enabled: false } }, ['fixture']))
  const status = await instance.ready
  expect(ctx.tools.schemas()).toEqual([])
  await ctx.credentials.set(credentialRef('MCP_TEST_RELOAD'), 'fixture-secret')
  await expect.poll(() => ctx.tools.schemas().map(tool => tool.name)).toEqual(['mcp__secret__read_label_000'])
  await ctx.credentials.unset(credentialRef('MCP_TEST_RELOAD'))
  await expect.poll(() => ctx.tools.schemas()).toEqual([])
  expect(status.current().state).toBe('waiting-credentials')
})
