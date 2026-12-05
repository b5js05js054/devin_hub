/** Human commands and recovery bookmarks for a configured local ACP provider.
 * @module @deepseek-ai/dsh-subagent-acp/session-command
 */
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type {} from '@deepseek-ai/dsh-working-directory'
import { z } from 'zod'
import type { Config } from './index.ts'
import { HumanConnection, SessionRefusal } from './human-connection.ts'

type SessionConfig = Config & Required<Pick<Config, 'disposeEofGraceMs' | 'disposeGraceMs' | 'sessionMaxBytes' | 'sessionTimeoutMs'>>
const bookmark = z.strictObject({ sessionId: z.string().min(1).max(1024), cwd: z.string().refine(isAbsolute) })
const usage = 'new | resume | send <text> | status | allow <id> | reject <id> | cancel | disconnect'

/** Register one human command and retain session identifiers through connection loss and Host restarts.
 * @param ctx - owning provider context.
 * @param config - trusted, resolved profile configuration.
 * @param name - explicit user command selecting this assistant.
 * @returns readiness of the scoped command and its durable bookmark store.
 */
export function mountSessionCommand(ctx: Context, config: SessionConfig, name: string): Promise<void> {
  return Promise.resolve(ctx.inject(['commands', 'workingDirectory', 'agents', 'storageDomain'], async (scope) => {
    // Changes to a provider selection, executable, args or explicit environment start a separate bookmark namespace.
    const fingerprint = createHash('sha256').update(JSON.stringify([name, config.providerName, config.command, config.args,
      Object.entries(config.env).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)])).digest('hex')
    const domain = await scope.storageDomain.open(defineDomain({
      name: 'acp_sessions_' + fingerprint, version: 1,
      tables: { parents: domainTable<SessionId, z.infer<typeof bookmark>>(bookmark) },
    }))
    const parents = domain.table('parents')
    const live = new Map<Agent, HumanConnection>()
    const closing = new AbortController()
    scope.effect(() => async () => {
      closing.abort()
      try { await Promise.all([...live.values()].map(link => link.close())) } finally { await domain.close() }
    })
    scope.on('agent/disposed', ({ agent }) => {
      const link = live.get(agent)
      if (link) void release(agent, link).catch(logCleanup)
    })

    function logCleanup(error: unknown): void { scope.logger.warn('ACP process cleanup failed: %o', error) }

    async function release(agent: Agent, link: HumanConnection): Promise<void> {
      await link.close()
      if (live.get(agent) === link) live.delete(agent)
    }

    async function connect({ agent, signal }: CommandInvocation, resume: boolean): Promise<CommandResult> {
      const previous = live.get(agent)
      if (previous && !previous.closed) throw new SessionRefusal('Already connected. Disconnect before selecting a session.')
      if (previous) await release(agent, previous)
      if (live.has(agent)) throw new SessionRefusal('Another connection is being established.')
      const control = AbortSignal.any([signal, closing.signal])
      control.throwIfAborted()
      if (scope.agents.get(agent.id) !== agent) throw new SessionRefusal('The parent session has closed.')
      if (!(scope.subprocess instanceof LocalSubprocessRuntime)) throw new SessionRefusal('This command requires the local subprocess provider.')
      const saved = resume ? parents.get(agent.id) : undefined
      if (resume && !saved) throw new SessionRefusal('No saved ACP session for this parent and provider. Use new.')
      const cwd = saved?.cwd ?? scope.workingDirectory.get(agent.session)
      if (!isAbsolute(cwd)) throw new SessionRefusal('The parent session requires an absolute working directory.')
      const child = scope.subprocess.spawn({ argv: [config.command, ...config.args], cwd, env: config.env,
        graceMs: config.disposeGraceMs, stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' } })
      const link = new HumanConnection(child, config.disposeEofGraceMs, config.sessionMaxBytes, config.sessionTimeoutMs, logCleanup)
      live.set(agent, link)
      const abort = (): void => { void link.close().catch(logCleanup) }
      control.addEventListener('abort', abort, { once: true })
      try {
        return await link.open(cwd, saved?.sessionId, sessionId => parents.put(agent.id, { sessionId, cwd }))
      } catch (error: unknown) {
        await release(agent, link)
        throw error
      } finally {
        control.removeEventListener('abort', abort)
      }
    }

    scope.commands.register({
      name, description: 'Talk to the configured local text assistant ' + config.providerName + '.', input: { hint: usage },
      async handler(invocation): Promise<CommandResult> {
        const { agent, rawInput } = invocation
        const input = rawInput.trim()
        try {
          if (scope.agents.get(agent.id) !== agent || closing.signal.aborted) throw new SessionRefusal('The parent session has closed.')
          if (input === 'new' || input === 'resume') return await connect(invocation, input === 'resume')
          const link = live.get(agent)
          if (!link) throw new SessionRefusal('Connect with new or resume first.')
          if (input === 'status') return link.status()
          if (input === 'cancel' || input === 'disconnect') {
            await release(agent, link)
            return { kind: 'success', text: 'Disconnected. Use resume to continue.' }
          }
          const decision = /^(allow|reject) ([a-f0-9-]+)$/u.exec(input)
          if (decision?.[2]) return link.decide(decision[2], decision[1] === 'allow')
          const message = /^\s*send[\t\n\r ]([\s\S]+)$/u.exec(rawInput)?.[1]
          if (message?.trim()) return link.send(message)
          return { kind: 'error', text: usage }
        } catch (error: unknown) {
          if (error instanceof SessionRefusal) return { kind: 'error', text: error.message }
          scope.logger.warn('ACP session operation failed: %o', error)
          return { kind: 'error', text: 'Local assistant operation failed. Check the session and provider configuration before retrying.' }
        }
      },
    })
  })).then(() => {})
}
