/** Management operations do not publish tools, reserve names or start browser authorization implicitly. */
import { Context } from '@deepseek-ai/cordis'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { publicLabels } from './discovery-labels.ts'

it('probes a server without publishing tools or reserving its live namespace', async () => {
  const endpoint = await publicLabels(2)
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close() })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const Host = Reflect.get(McpClient, 'McpClientHost')
  expect(Host, 'MCP managing Host capability exists').toBeTypeOf('function')
  const host = new Host(ctx)
  const config = host.validate({ transport: 'streamable-http', serverName: 'labels', url: endpoint.url }, ['fixture'])
  const result = await host.probe(config, { maxToolNames: 1 })
  expect(result).toMatchObject({ ok: true, closeConfirmed: true, toolNames: ['read_label_000'], truncated: true })
  expect(ctx.tools.schemas()).toEqual([])
  const instance = host.mount(config)
  const status = await instance.ready
  expect(status.current()).toMatchObject({ state: 'connected' })
  expect((await instance.dispose())?.closeConfirmed).toBe(true)
})
