/** The on-demand catalog is a logged prompt provider filtered by the current Agent's permissions. */
import { Context } from '@deepseek-ai/cordis'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createScope } from '@deepseek-ai/dsh-scope'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { expect, it, onTestFinished } from 'vitest'
import { publicLabels } from './discovery-labels.ts'

it('lists only the current permitted raw names and removes the catalog with its server', async () => {
  const endpoint = await publicLabels(2)
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close() })
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  const agent = await loop.create(SessionId('mcp-catalog'))
  const row = ctx.plugin(McpClient, { transport: 'streamable-http', serverName: 'labels', url: endpoint.url,
    toolLoading: 'on-demand', failOnStartupError: true, reconnect: { enabled: false } })
  await row.await()
  await ctx.plugin({ inject: ['tools'], apply(inner: Context) {
    createScope(inner, agent).ctx.tools.restrict({ deny: ['mcp__labels__read_label_001'] })
  } })
  const text = (await ctx.systemPrompt.assemble({ scope: agent })).sections.map(section => section.text).join('\n')
  expect(text).toContain('read_label_000')
  expect(text).not.toContain('read_label_001')
  await row.dispose()
  expect((await ctx.systemPrompt.assemble({ scope: agent })).sections.map(section => section.text).join('\n')).not.toContain('read_label_000')
})
