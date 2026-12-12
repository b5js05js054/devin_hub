/** Browser-visible terminal backend using only the active execution tree's captured capabilities. */
import type { Context } from '@deepseek-ai/cordis'
import { ExecutionWorldError } from '@deepseek-ai/dsh-execution-world'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { TerminalBackendCleanupError } from '@deepseek-ai/dsh-terminal'
import type { TerminalBackend, TerminalBackendSpawnSpec } from '@deepseek-ai/dsh-terminal'
import type { Config } from './config.ts'
import { PanelSession, startup } from './session.ts'

/** Owns backend waits and marks; the controller independently owns every allocated process. */
export class PanelBackend implements TerminalBackend {
  readonly type: string
  private readonly sessions = new Set<PanelSession>()
  private readonly lifetime = new AbortController()

  constructor(private readonly ctx: Context, private readonly config: Config) { this.type = config.backendType }

  async spawn(spec: TerminalBackendSpawnSpec): Promise<PanelSession> {
    const signal = AbortSignal.any([this.lifetime.signal, ...spec.signal === undefined ? [] : [spec.signal]])
    signal.throwIfAborted()
    if (spec.owner.session.header.origin === 'subagent') throw new HarnessError('Subagents cannot open browser-panel terminals.', 'TERMINAL_OWNER_REQUIRED')
    if (spec.exec === undefined || spec.exec.agent !== spec.owner) {
      throw new ExecutionWorldError('WORLD_CAPABILITY_UNAVAILABLE', 'Opening a visible terminal requires an active captured execution world.')
    }
    const world = await this.ctx.executionWorlds.resolve(spec.exec)
    if (world.terminal === undefined || world.sandboxPolicy === undefined || world.cwd === undefined) {
      throw new ExecutionWorldError('WORLD_CAPABILITY_UNAVAILABLE', 'The selected execution host has no paired terminal capability. Select a host with terminal support.')
    }
    if (world.sandboxPolicy.mode !== 'danger-full-access' && world.terminal.confine === undefined) {
      throw new ExecutionWorldError('WORLD_CAPABILITY_UNAVAILABLE', 'The selected execution host cannot confine terminals under the current file policy.')
    }
    const terminal = await this.ctx.terminalController.openAgent(spec.owner, {
      title: spec.name ?? spec.sessionId, cols: this.config.cols, rows: this.config.rows,
      ...spec.cwd === undefined ? {} : { cwd: spec.cwd },
    }, signal, { fs: world.fs, cwd: world.cwd, policy: world.sandboxPolicy, terminal: world.terminal })
    const session = new PanelSession(terminal, this.config)
    this.sessions.add(session)
    try {
      session.motd = await startup(terminal, this.config, signal)
      signal.throwIfAborted()
      return session
    } catch (error: unknown) {
      try { await session.dispose('Panel startup failed') }
      catch (cleanupError: unknown) { throw new TerminalBackendCleanupError(error, cleanupError) }
      finally { this.sessions.delete(session) }
      throw error
    }
  }

  /** @returns after all backend-owned waits and marks stop; transferred processes stay controller-owned. */
  async dispose(): Promise<void> {
    this.lifetime.abort(new Error('Panel backend disposed'))
    const results = await Promise.allSettled([...this.sessions].map(session => session.dispose('Panel backend disposed')))
    this.sessions.clear()
    const errors = results.flatMap((result): unknown[] => {
      if (result.status !== 'rejected') return []
      const reason: unknown = result.reason
      return [reason]
    })
    if (errors.length !== 0) throw new AggregateError(errors, 'Panel backend cleanup failed')
  }
}
