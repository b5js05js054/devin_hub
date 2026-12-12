/** A configured OAuth MCP entry never starts consent or sends an unauthenticated tool generation. */
import { Context } from '@deepseek-ai/cordis'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { publicLabels } from './discovery-labels.ts'

it('keeps OAuth servers unregistered until a compatible saved grant exists', async () => {
  const endpoint = await publicLabels(1)
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close() })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const host = new McpClient.McpClientHost(ctx)
  const config = host.validate({ transport: 'streamable-http', serverName: 'oauth', url: endpoint.url,
    oauth: { credentialKey: 'mcp-client/oauth' }, reconnect: { enabled: false } }, ['fixture'])
  const instance = host.mount(config)
  await instance.ready.catch(() => undefined)
  expect(ctx.tools.schemas()).toEqual([])
})
