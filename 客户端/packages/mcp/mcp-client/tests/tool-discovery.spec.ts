/** Only tools registered through MCP discovery participate in on-demand presentation. */
import { Context } from '@deepseek-ai/cordis'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { mountDiscoveryAgents } from '../../../core/tools/tests/fixtures/discovery-agents.ts'
import { expect, it } from 'vitest'
import { publicLabels } from './discovery-labels.ts'

it.each([true, false])('projects real tools/list registrations with discovery=%s', async (discovery) => {
  const endpoint = await publicLabels(1)
  const name = 'mcp__labels__read_label_000'
  const ctx = new Context()
  try {
    const create = await mountDiscoveryAgents(ctx, discovery)
    const agent = await create('mcp-test')
    let id = 0
    const call = (tool: string, args = {}) => ctx.tools.execute({
      name: tool, agent, arguments: args, callId: ToolCallId(String(++id)), signal: new AbortController().signal,
    })
    const manage = (action: string) => call('tool_discovery', { action, query: name })
    const row = ctx.plugin(McpClient, { transport: 'streamable-http', serverName: 'labels', url: endpoint.url,
      headers: {}, toolCallTimeoutMs: 2_000, failOnStartupError: true, reconnect: { enabled: false } })
    await row.await()
    const schemas = (await ctx.systemPrompt.assemble({ scope: agent })).tools
    expect(schemas.map(tool => tool.name)).toEqual(discovery ? ['tool_discovery'] : [name])
    expect(schemas[0]).not.toHaveProperty('deferLoading')
    if (discovery) {
      expect((await call(name)).isError).toBe(true)
      expect((await manage('search')).value).toEqual({ matches: [{ name, active: false }], more: false })
      expect((await manage('activate')).isError).toBe(false)
    }
    expect(endpoint.reads).toEqual([])
    expect((await call(name)).content).toEqual([{ type: 'text', text: 'Violet specimen 43' }])
    if (discovery) {
      expect((await manage('revoke')).isError).toBe(false)
      expect((await call(name)).isError).toBe(true)
      expect((await manage('activate')).isError).toBe(false)
    }
    await row.dispose()
    expect((await ctx.systemPrompt.assemble({ scope: agent })).tools).toEqual([])
    expect((await call(name)).isError).toBe(true)
    expect(endpoint.reads).toEqual(['read_label_000'])
  } finally {
    await ctx.fiber.dispose()
    await endpoint.close()
  }
})
