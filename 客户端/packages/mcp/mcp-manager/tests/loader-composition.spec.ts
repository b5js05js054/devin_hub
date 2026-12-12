/** Managed MCP servers enter through real YAML, retain configuration and withdraw every model tool. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { publicLabels } from './fixture-server.ts'
import McpServerManager from '../src/index.ts'

it('loads and restarts managed servers from cordis.yml without enabling disabled entries', async () => {
  const endpoint = await publicLabels(1)
  const ctx = new Context()
  const root = await mkdtemp(join(tmpdir(), 'dsh-mcp-manager-'))
  onTestFinished(async () => { await ctx.fiber.dispose(); await endpoint.close(); await rm(root, { recursive: true, force: true }) })
  expect(McpServerManager, 'MCP manager Loader service exists').toBeTypeOf('function')
  const path = join(root, 'cordis.yml')
  await writeFile(path, JSON.stringify([
    { name: 'cordis:prompt' }, { name: 'cordis:tools' },
    { name: 'cordis:manager', config: { servers: {
      labels: { transport: 'streamable-http', url: endpoint.url, toolLoading: 'eager', reconnect: { enabled: false } },
      sleeping: { transport: 'streamable-http', url: endpoint.url, enabled: false },
    } } },
  ]))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.prompt = SystemPrompt
  ctx.loader.builtins.tools = ToolRuntime
  ctx.loader.builtins.manager = McpServerManager
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  await expect.poll(() => ctx.tools.schemas().map(tool => tool.name)).toEqual(['mcp__labels__read_label_000'])
  expect(ctx.mcpManager.list().find(row => row.name === 'sleeping')?.status).toEqual({ state: 'disabled' })
  await ctx.mcpManager.restart('labels')
  await expect.poll(() => ctx.tools.schemas().map(tool => tool.name)).toEqual(['mcp__labels__read_label_000'])
  await ctx.fiber.dispose()
})
