/** Per-server loaders preserve the current registry's Agent authority. */
import { Context } from '@deepseek-ai/cordis'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { expect, it, onTestFinished } from 'vitest'
import { createScope } from '@deepseek-ai/dsh-scope'
import { publicLabels } from './discovery-labels.ts'

it('loads one server tool for only the calling Agent and withdraws it on unload', async () => {
  const endpoint = await publicLabels(2)
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close() })
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  const first = await loop.create(SessionId('mcp-first'))
  const second = await loop.create(SessionId('mcp-second'))
  const row = ctx.plugin(McpClient, { transport: 'streamable-http', serverName: 'labels', url: endpoint.url,
    toolLoading: 'on-demand', failOnStartupError: true, reconnect: { enabled: false } })
  await row.await()
  const name = 'mcp__labels__read_label_000'
  const loader = 'mcp__labels__load_tools'
  const schemas = async (agent: typeof first) => (await ctx.systemPrompt.assemble({ scope: agent })).tools.map(tool => tool.name)
  let id = 0
  const call = (agent: typeof first, tool: string, args = {}) => ctx.tools.execute({
    name: tool, agent, arguments: args, callId: ToolCallId(String(++id)), signal: new AbortController().signal,
  })
  expect(await schemas(first)).toEqual([loader])
  expect((await call(first, name)).isError).toBe(true)
  expect((await call(first, loader, { tools: ['read_label_000'] })).isError).toBe(false)
  expect(await schemas(first)).toEqual([loader, name])
  let lift = () => {}
  const denied = await ctx.plugin({ inject: ['tools'], apply(inner: Context) {
    lift = createScope(inner, first).ctx.tools.restrict({ deny: [name] })
  } })
  expect((await call(first, name)).isError).toBe(true)
  expect((await call(first, loader, { tools: ['read_label_001', 'read_label_000'] })).isError).toBe(true)
  expect(await schemas(first)).toEqual([loader])
  lift()
  await denied.dispose()
  expect(await schemas(second)).toEqual([loader])
  expect((await call(second, name)).isError).toBe(true)
  expect((await call(first, name)).content).toEqual([{ type: 'text', text: 'Violet specimen 43' }])
  await row.dispose()
  expect(await schemas(first)).toEqual([])
  expect((await call(first, name)).isError).toBe(true)
})
