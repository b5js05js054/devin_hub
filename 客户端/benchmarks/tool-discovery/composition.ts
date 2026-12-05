/** A real Loader and configuration file in a private world, with a loopback Messages provider. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { adapter, MODEL } from '../../packages/llm/llm-deepseek/tests/helpers.ts'

/**
 * Run an isolated Cordis composition with the production Agent loop and Messages adapter.
 * @param discovery - whether each Agent starts with deferred tools hidden.
 * @param baseURL - local Messages fixture endpoint.
 * @param mcpURL - local MCP server listing the public label tools.
 * @param run - scenario using the mounted services.
 * @returns the scenario result after teardown.
 */
export async function withDiscoveryHost<T>(discovery: boolean, baseURL: string, mcpURL: string, run: (ctx: Context) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-tool-discovery-'))
  const ctx = new Context()
  try {
    const config = join(root, 'cordis.yml')
    const modules = { sessions: SessionStore, projections: SessionProjectionRegistry, llm: LlmRuntime,
      agents: AgentRegistry, prompt: SystemPrompt, tools: ToolRuntime, loop: AgentLoop, mcp: McpClient }
    const rows = Object.keys(modules).map(key => ({ id: key, name: 'cordis:' + key,
      ...key === 'tools' ? { config: { discovery } } : {},
      ...key === 'loop' ? { config: { agents: [] } } : {},
      ...key === 'mcp' ? { config: { transport: 'streamable-http', serverName: 'labels', url: mcpURL, failOnStartupError: true, reconnect: { enabled: false } } } : {},
    }))
    await writeFile(config, JSON.stringify(rows))
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    Object.assign(ctx.loader.builtins, modules, { include: Include })
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    ctx.llm.registerAdapter(['deepseek-official'], adapter({ baseURL, models: [{ id: MODEL }], thinking: 'disabled' }))
    return await run(ctx)
  } finally {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  }
}
