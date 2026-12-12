/** Bounded, non-registering MCP negotiation and catalog probe. */
import { Client } from '@modelcontextprotocol/client'
import type { Context } from '@deepseek-ai/cordis'
import { McpGeneration } from './generation.ts'
import { McpTemplateBinding } from './credentials.ts'
import { McpOAuthCredentials } from './oauth-credentials.ts'
import type { Config } from './index.ts'
import type { McpProbeResult, McpProbeStage, McpProbeSuccess, McpProbeFailure } from './types.ts'

/** Probe limits; omitted fields use the interactive defaults. */
export interface McpProbeOptions { timeoutMs?: number; maxPages?: number; maxToolNames?: number; signal?: AbortSignal }

/**
 * Negotiate and list without reserving a name or registering any model tools.
 * @param ctx - Host capability context.
 * @param config - validated transport.
 * @param options - complete operation budget, listing bounds, and cancellation.
 * @returns stage-classified outcome and independent cleanup confirmation.
 */
export async function probeServer(ctx: Context, config: Config, options: McpProbeOptions = {}): Promise<McpProbeResult> {
  const timeoutMs = options.timeoutMs ?? 10_000
  const maxPages = options.maxPages ?? 16
  const maxToolNames = options.maxToolNames ?? 512
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxPages) || maxPages < 1
    || !Number.isSafeInteger(maxToolNames) || maxToolNames < 1) throw new TypeError('MCP probe limits must be positive')
  const binding = new McpTemplateBinding(ctx, config)
  const started = Date.now()
  const client = new Client({ name: 'dsh-mcp-probe', version: '1' }, { capabilities: {}, versionNegotiation: { mode: 'auto' } })
  const generation = new McpGeneration(client, config.closeTimeoutMs ?? 5000, () => 'MCP probe cleanup failed')
  const abort = () => { void generation.close() }
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  let stage: McpProbeStage = 'connect'
  let result: McpProbeSuccess | McpProbeFailure
  const remaining = () => timeoutMs - (Date.now() - started)
  try {
    const resolved = await generation.run(signal => binding.resolve(signal), remaining())
    const oauth = resolved.transport === 'streamable-http' && resolved.oauth !== undefined ? new McpOAuthCredentials(ctx, resolved.oauth) : undefined
    const grant = oauth === undefined || resolved.transport !== 'streamable-http' ? undefined
      : await generation.run(signal => oauth.read(new URL(resolved.url).href, signal), remaining())
    if (grant !== undefined) binding.remember(grant.tokens.access_token)
    const auth = oauth === undefined || grant === undefined ? undefined : oauth.transport(grant, generation.lifetime.signal, globalThis.fetch)
    await generation.connect(resolved, remaining(), auth?.fetch, auth?.authProvider)
    stage = 'list'
    const toolNames: string[] = []
    let cursor: string | undefined
    let truncated = false
    if (client.getServerCapabilities()?.tools !== undefined) {
      for (let page = 0; page < maxPages; page++) {
        const response = await generation.run(signal => client.request({ method: 'tools/list',
          ...(cursor === undefined ? {} : { params: { cursor } }) }, { signal }), remaining())
        for (const tool of response.tools) {
          if (toolNames.length >= maxToolNames) { truncated = true; break }
          toolNames.push(tool.name)
        }
        cursor = response.nextCursor
        if (cursor === undefined || truncated) break
        if (page === maxPages - 1) truncated = true
      }
    }
    const info = client.getServerVersion()
    result = { ok: true, toolNames, truncated, durationMs: Date.now() - started,
      ...(info === undefined ? {} : { serverInfo: { name: info.name, version: info.version } }) }
  } catch (error) {
    ctx.logger.warn('MCP probe failed at %s', stage)
    result = { ok: false, stage, message: options.signal?.aborted ? 'probe aborted' : binding.redacting ? binding.diagnostic(error, 'probe') : error instanceof Error ? error.message : 'MCP probe failed', durationMs: Date.now() - started }
  } finally { options.signal?.removeEventListener('abort', abort) }
  return { ...result, ...await generation.close() }
}
