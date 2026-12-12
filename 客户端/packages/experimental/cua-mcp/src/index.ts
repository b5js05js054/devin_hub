/** Standalone CUA MCP stdio frontend mounted only by the cua-mcp profile. */
import { isAbsolute } from 'node:path'
import { mkdir } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { Command, CommanderError } from 'commander'
import { exitOnStdinEnd, internals } from '@deepseek-ai/dsh-cmdline'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { createCuaMcpServer } from './server.ts'

/** Loader plugin identity. */
export const name = 'experimental-cua-mcp'
/** Launcher arguments arrive before stdio is claimed. */
export const inject = ['cmdlineArgs']
/** Standalone connection policy and deployment-owned bounds. */
export interface Config {
  /** Absolute directory used by this connection's program environment. */
  workspace: string
  /** Elicit task access through the client or explicitly allow applications for this connection. */
  consent: 'allow' | 'elicit'
  /** Maximum UTF-8 bytes in one submitted program. */
  maxCodeBytes: number
  /** Maximum UTF-8 JSON bytes in one complete tool result, including encoded images. */
  maxResultBytes: number
  /** Maximum bytes accumulated by the stdio receive buffer. */
  maxInputBytes: number
}
/** Validate profile configuration before accepting the invocation. */
export const Config = Schema.object({
  workspace: Schema.string().required(),
  consent: Schema.union(['allow', 'elicit']).default('elicit'),
  maxCodeBytes: Schema.number().step(1).min(1).default(262144),
  maxResultBytes: Schema.number().step(1).min(1024).default(8388608),
  maxInputBytes: Schema.number().step(1).min(1024).default(1048576),
}) satisfies Schema<Record<string, unknown>, Config>

/**
 * Accept a profile invocation and claim stdio only after all required services are available.
 * @param ctx Owning Host with launcher arguments and bounded exit.
 * @param config Validated workspace, policy and resource bounds.
 */
export function apply(ctx: Context, config: Config): void {
  const args = ctx.get('cmdlineArgs')
  const exit = ctx.get('appExit')
  if (args === undefined || exit === undefined) throw new Error('CUA MCP requires the dsh profile launcher')
  const command = new Command().name('dsh --profile cua-mcp')
    .description('Serve Computer Use tools over MCP stdio without a model or Web server.')
    .exitOverride().configureOutput({ writeOut: text => { internals.stderr.write(text) }, writeErr: text => { internals.stderr.write(text) } })
  command.action(() => {
    if (!isAbsolute(config.workspace)) command.error('CUA MCP workspace must be absolute')
    exitOnStdinEnd(ctx, 'cua-mcp.stdin')
    ctx.inject(['agents', 'ptcRuntime', 'tools', 'fs', 'userQuestions'], async scope => {
      const lifetime = new AbortController()
      const connection = (async () => {
        await mkdir(config.workspace, { recursive: true })
        lifetime.signal.throwIfAborted()
        return createCuaMcpServer(scope, { cwd: config.workspace, consent: config.consent, signal: lifetime.signal,
          maxCodeBytes: config.maxCodeBytes, maxResultBytes: config.maxResultBytes })
      })()
      scope.effect(() => async () => {
        lifetime.abort()
        let adapter: Awaited<typeof connection>
        try { adapter = await connection } catch (error) {
          scope.logger.debug(`CUA MCP startup did not acquire a connection: ${String(error)}`)
          return
        }
        await adapter.dispose()
      }, 'cua-mcp.connection')
      const adapter = await connection
      lifetime.signal.throwIfAborted()
      try {
        await adapter.server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: config.maxInputBytes }))
      } catch (error) { await adapter.dispose(); throw error }
    })
  })
  try { command.parse(args.get(), { from: 'user' }) } catch (error) {
    if (!(error instanceof CommanderError)) throw error
    exit(error.exitCode)
  }
}
