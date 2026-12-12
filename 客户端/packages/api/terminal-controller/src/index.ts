/** Session-owned user terminals with the execution environment's system-user permissions. */
import { randomUUID } from 'node:crypto'
import { Context, FiberState } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Remote, RemoteError, TypertRemoteService, type RemoteStream } from '@deepseek-ai/dsh-typert-protocol'
import { discoverShells, resolveShell } from './shells.ts'
import { AgentTerminalError, BrowserTerminal } from './terminal.ts'
import { TerminalRetention } from './retention.ts'
import type {
  TerminalShell, TerminalInput, TerminalCreateRequest, TerminalEnvironment, TerminalFrame, TerminalRetentionFrame,
  TerminalScreenPage, TerminalScreenRequest, WebTerminalId, WebTerminalInfo,
} from './types.ts'
import type { AgentTerminal, AgentTerminalRequest, AgentTerminalExecution } from './host-types.ts'

export type * from './types.ts'
export type * from './host-types.ts'
export { AgentTerminalError } from './terminal.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Interactive user terminals, separate from the Agent terminal tool registry. */
    terminalController: TerminalController
  }
}

/** Deployment limits and an optional shell profile. */
export interface Config {
  /** Explicit shell profile; omission uses the execution environment's default shell. */
  readonly shell?: {
    /** Executable path or PATH name, verified by the subprocess provider. */
    path: string
    /** User-visible profile name. */
    name: string
    /** Arguments passed to the interactive shell. */
    args: string[]
  } | undefined
  /** Executable names or paths checked for the new-terminal shell selector. */
  readonly shellCandidates: string[]
  /** Maximum retained terminals and pending allocations per Session. */
  readonly maxTerminals: number
  /** Maximum terminal width in columns. */
  readonly maxCols: number
  /** Maximum terminal height in rows. */
  readonly maxRows: number
  /** Screen history rows retained for reconnecting clients. */
  readonly scrollback: number
  /** Maximum queued UTF-8 frame bytes per output follower and in the Client input buffer. */
  readonly maxBufferedBytes: number
  /** Maximum raw UTF-8 bytes per input command and across unacknowledged Client input. */
  readonly maxInputBytes: number
  /** Provider process-termination grace period in milliseconds. */
  readonly disposeGraceMs: number
  /** Continuous confirmed idle time without window holds before reclamation; zero disables reclamation. */
  readonly unattendedTimeoutMs: number
  /** Interval between unattended shell and process observations. */
  readonly activityPollIntervalMs: number
  /** Delay before retrying failed owned terminal cleanup. */
  readonly cleanupRetryMs: number
}

interface TerminalAllocation {
  info: WebTerminalInfo
  readonly cleanup: TerminalRetention
}

interface OwnedSession {
  readonly lifetime: AbortController
  readonly closedIds: Set<WebTerminalId>
  cleanup?: Promise<void>
  readonly terminals: Map<WebTerminalId, BrowserTerminal>
  readonly pending: Map<WebTerminalId, Promise<BrowserTerminal>>
  readonly allocations: Map<WebTerminalId, TerminalAllocation>
}

/** Typed Remote control of transient Session-owned terminal processes. */
export class TerminalController extends TypertRemoteService {
  static inject = ['subprocess', 'sandboxPolicy', 'workingDirectory', 'typert']
  static Config: z<Config> = z.object({
    shell: z.union([z.object({
      path: z.string().required(), name: z.string().required(), args: z.array(z.string()).default([]),
    }), z.const(undefined)]),
    shellCandidates: z.array(z.string().min(1)).default(['zsh', 'bash', 'fish', 'pwsh', 'powershell', 'cmd']),
    maxTerminals: z.number().step(1).min(1).default(8),
    maxCols: z.number().step(1).min(2).default(500),
    maxRows: z.number().step(1).min(1).default(200),
    scrollback: z.number().step(1).min(0).default(1000),
    maxBufferedBytes: z.number().step(1).min(1024).default(2 * 1024 * 1024),
    maxInputBytes: z.number().step(1).min(1).default(64 * 1024),
    disposeGraceMs: z.number().step(1).min(1).default(1000),
    unattendedTimeoutMs: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(7_200_000),
    activityPollIntervalMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(30_000),
    cleanupRetryMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(60_000),
  })

  private readonly owners = new Map<SessionId, OwnedSession>()
  private readonly lifetime = new AbortController()
  private readonly rosters = new Map<SessionId, Set<() => void>>()

  /**
   * @param ctx - Host context carrying typed Remote and execution providers.
   * @param config - validated terminal limits and optional shell profile.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'terminalController', { namespace: 'terminal' })
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('Terminal controller disposed'))
      const results = await Promise.allSettled([...this.owners].map(([id, owner]) => this.disposeOwner(id, owner)))
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
      if (errors.length > 0) throw new AggregateError(errors, 'Browser terminal cleanup failed')
    }, 'terminal-controller.processes')
  }

  /**
   * Read the Session's current directory and terminal limits without filesystem validation or shell lookup.
   * @param agent - Session owner supplied by the Gateway.
   * @param signal - request cancellation.
   * @returns the logged current directory and terminal limits; retained terminals keep their own process directories.
   */
  @Remote
  environment(agent: Agent, signal: AbortSignal): TerminalEnvironment {
    signal.throwIfAborted()
    const { workingDirectory } = this.execution(agent)
    return { cwd: workingDirectory.get(agent.session),
      maxInputBytes: this.config.maxInputBytes, maxBufferedBytes: this.config.maxBufferedBytes, maxCols: this.config.maxCols,
      maxRows: this.config.maxRows, scrollback: this.config.scrollback }
  }

  /**
   * Discover installed shells in the Session's execution environment.
   * @param agent - Session owner supplied by the Gateway.
   * @param signal - request cancellation.
   * @returns verified profiles, with the configured or system default first.
   */
  @Remote
  shells(agent: Agent, signal: AbortSignal): Promise<TerminalShell[]> {
    signal.throwIfAborted()
    return discoverShells(this.execution(agent).subprocess, this.config.shell, this.config.shellCandidates, signal)
  }

  /**
   * List retained terminals without resolving or activating an Agent.
   * @param sessionId - displayed Session identity, including offline history.
   * @returns terminals retained for this Host lifetime.
   */
  @Remote
  list(sessionId: SessionId): WebTerminalInfo[] {
    const owner = this.owners.get(sessionId)
    if (owner === undefined) return []
    return [...owner.terminals.values(), ...owner.allocations.values()].map(terminal => terminal.info)
  }

  /**
   * Observe retained terminal metadata without activating a Session Agent.
   * @param sessionId - displayed Session identity.
   * @param signal - observation cancellation; terminals remain owned by the controller.
   * @returns complete terminal rosters.
   */
  @Remote({ mode: 'stream' })
  async *watch(sessionId: SessionId, signal: AbortSignal): AsyncIterable<WebTerminalInfo[]> {
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    lifetime.throwIfAborted()
    let dirty = true
    let wake: (() => void) | undefined
    const changed = (): void => { dirty = true; wake?.() }
    const listeners = this.rosters.get(sessionId) ?? new Set<() => void>()
    this.rosters.set(sessionId, listeners)
    listeners.add(changed)
    lifetime.addEventListener('abort', changed, { once: true })
    try {
      while (!lifetime.aborted) {
        if (dirty) { dirty = false; yield this.list(sessionId); continue }
        await new Promise<void>((resolve) => { wake = resolve })
        wake = undefined
      }
    } finally {
      lifetime.removeEventListener('abort', changed)
      listeners.delete(changed)
      if (listeners.size === 0) this.rosters.delete(sessionId)
    }
  }

  private rosterChanged(sessionId: SessionId): void {
    for (const listener of this.rosters.get(sessionId) ?? []) listener()
  }

  /**
   * Allocate a user shell once for a caller-generated identity, without Agent sandbox or approval restrictions.
   * @param agent - Session owner supplied by the Gateway.
   * @param request - initial dimensions and idempotency identity.
   * @param signal - allocation cancellation; committed terminals survive disconnection.
   * @returns the existing or newly committed terminal.
   */
  @Remote
  async create(agent: Agent, request: TerminalCreateRequest, signal: AbortSignal): Promise<WebTerminalInfo> {
    return this.allocate(agent, request, signal)
  }

  private async allocate(agent: Agent, request: TerminalCreateRequest, signal: AbortSignal,
    agentRequest?: AgentTerminalRequest, agentExecution?: AgentTerminalExecution): Promise<WebTerminalInfo> {
    this.lifetime.signal.throwIfAborted()
    if (!/^[\w-]{1,128}$/u.test(request.id)) throw new Error('Invalid terminal identity')
    this.dimensions(request.cols, request.rows)
    const owner = this.owner(agent)
    owner.lifetime.signal.throwIfAborted()
    this.requireOpen(owner, request.id)
    const existing = owner.terminals.get(request.id)
    if (existing !== undefined) return existing.info
    const pending = owner.pending.get(request.id)
    if (pending !== undefined) {
      const terminal = await pending
      this.requireOpen(owner, request.id)
      return terminal.info
    }
    if (new Set([...owner.terminals.keys(), ...owner.pending.keys(), ...owner.allocations.keys()]).size >= this.config.maxTerminals) throw new RemoteError('terminal/limit-reached', 'Session terminal limit reached', { limit: this.config.maxTerminals })
    const allocation = this.spawn(agent, owner, request,
      AbortSignal.any([signal, this.lifetime.signal, owner.lifetime.signal]), agentRequest, agentExecution)
    owner.pending.set(request.id, allocation)
    try {
      const terminal = await allocation
      owner.terminals.set(request.id, terminal)
      owner.allocations.delete(request.id)
      this.rosterChanged(agent.id)
      terminal.monitor(this.config, () => { owner.closedIds.add(request.id) }, () => {
        owner.terminals.delete(request.id)
        this.rosterChanged(agent.id)
      }, (error) => { this.ctx.logger.error('Browser terminal cleanup failed', error) })
      this.requireOpen(owner, request.id)
      return terminal.info
    } finally {
      owner.pending.delete(request.id)
    }
  }

  /**
   * Retain an existing terminal for a window without activating its Agent or taking input control.
   * @param sessionId - owning Session identity, including an inactive saved layout.
   * @param id - retained Host terminal identity.
   * @param signal - physical Remote stream cancellation.
   * @returns a hold acknowledgement followed by an open lifetime stream.
   */
  @Remote({ mode: 'stream' })
  retain(sessionId: SessionId, id: WebTerminalId, signal: AbortSignal): AsyncIterable<TerminalRetentionFrame> {
    const owner = this.owners.get(sessionId)
    const terminal = owner?.terminals.get(id)
    if (terminal === undefined || owner?.closedIds.has(id) === true || owner?.lifetime.signal.aborted === true) {
      throw new RemoteError('terminal/unavailable', 'Terminal is closing or unavailable', {})
    }
    return terminal.retain(signal)
  }

  /**
   * Attach terminal input and output to one physical Remote stream.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param signal - attachment cancellation; the process remains alive and input is never replayed.
   * @returns screen recovery, output, writable state and provider-acceptance acknowledgements.
   */
  @Remote({ mode: 'stream' })
  attach(agent: Agent, id: WebTerminalId, signal: AbortSignal): RemoteStream<TerminalFrame, TerminalInput> {
    const invocation = this.ctx.invocation
    if (invocation === undefined) throw new Error('Terminal attachment requires a Remote invocation')
    return this.terminal(agent, id).attach(invocation.uplink<TerminalInput>(), this.config, signal, invocation.uplinkWindow)
  }

  /**
   * Rename a terminal without changing its shell.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @param title - nonempty display title, at most 120 characters.
   */
  @Remote
  rename(agent: Agent, id: WebTerminalId, title: string): void {
    if (title.trim().length === 0 || title.length > 120) throw new Error('Terminal title must contain 1–120 characters')
    this.terminal(agent, id).rename(title.trim())
  }

  /**
   * Close an identity to future creation and kill its process range; repeated closes succeed.
   * @param agent - Session owner supplied by the Gateway.
   * @param id - terminal identity.
   * @returns after provider cleanup succeeds. A failure retains the terminal for retry.
   */
  @Remote
  async close(agent: Agent, id: WebTerminalId): Promise<void> {
    const owner = this.owner(agent)
    owner.closedIds.add(id)
    // create publishes the allocation before this wait settles; close owns it even if create then rejects.
    await owner.pending.get(id)?.catch(() => { /* Creation reports its failure; close still owns any allocated process. */ })
    const terminal = owner.terminals.get(id)
    if (terminal !== undefined) {
      await terminal.close()
      owner.terminals.delete(id)
      this.rosterChanged(agent.id)
    } else {
      const allocation = owner.allocations.get(id)
      if (allocation === undefined) return
      await allocation.cleanup.close()
      owner.allocations.delete(id)
      this.rosterChanged(agent.id)
    }
  }

  /**
   * Open a browser-visible Agent shell under its current sandbox policy. No Remote endpoint exposes this capability.
   * @param agent - exact owner of the sandbox policy and retained shell.
   * @param request - title, dimensions and optional initial directory.
   * @param signal - allocation cancellation.
   * @param execution - captured world capabilities; omission retains trusted Session-provider allocation.
   * @returns Agent-only operations; the first human input permanently revokes mutation access.
   */
  async openAgent(agent: Agent, request: AgentTerminalRequest, signal: AbortSignal,
    execution?: AgentTerminalExecution): Promise<AgentTerminal> {
    if (agent.session.header.origin === 'subagent') throw new Error('Subagents cannot open browser-panel terminals.')
    if (request.title.trim().length === 0 || request.title.length > 120) throw new Error('Terminal title must contain 1–120 characters')
    const id = `agent-${randomUUID()}` as WebTerminalId
    let captured = execution
    if (captured === undefined) {
      const services = this.execution(agent)
      const ensure = services.workingDirectory.ensure.bind(services.workingDirectory)
      const initial = this.captureAgentExecution(agent)
      captured = { ...initial, cwd: await ensure(agent, signal) }
    }
    const launched = { ...captured.policy }
    await this.allocate(agent, { id, cols: request.cols, rows: request.rows }, signal, request, captured)
    const terminal = this.terminal(agent, id)
    const current = (): BrowserTerminal => {
      agent.ctx.fiber.assertActive()
      if (this.terminal(agent, id) !== terminal) throw new AgentTerminalError('TERMINAL_UNAVAILABLE', 'The terminal owner is unavailable.')
      return terminal
    }
    const samePolicy = (): void => {
      const policy = captured.terminal.currentPolicy()
      if (policy.mode !== launched.mode || policy.workspaceRoot !== launched.workspaceRoot || policy.sessionId !== launched.sessionId) {
        throw new AgentTerminalError('TERMINAL_POLICY_CHANGED', 'The Session file policy changed. Open a new Agent terminal; this terminal remains readable.')
      }
    }
    return {
      get pid() { return terminal.pid },
      get info() { return terminal.info },
      get revision() { return terminal.revision },
      changed: (revision, stop) => current().changed(revision, stop),
      drain: () => current().drain(),
      read: window => current().read(window),
      mark: () => current().markScreen(),
      write: (data, stop) => {
        if (Buffer.byteLength(data) > this.config.maxInputBytes) throw new Error('Terminal input exceeds the configured limit')
        return current().agentWrite(data, stop, samePolicy)
      },
      inspectForeground: () => current().inspectForeground(),
      signal: signal => current().agentSignal(signal, samePolicy),
      close: async () => {
        await current().agentClose(samePolicy)
        this.owner(agent).terminals.delete(id)
        this.owner(agent).closedIds.add(id)
        this.rosterChanged(agent.id)
      },
    }
  }

  /**
   * Read an existing Session terminal without attaching or taking input control.
   * @param agent - owning Session Agent.
   * @param id - retained terminal identity.
   * @param request - newest-relative line and byte bounds.
   * @returns rendered screen text; no terminal command is sent.
   */
  readScreen(agent: Agent, id: WebTerminalId, request: TerminalScreenRequest): TerminalScreenPage {
    return this.terminal(agent, id).read(request)
  }

  /** @param agent - owning Session Agent. @param id - retained terminal identity. @returns shell activity without taking control. */
  async inspectActivity(agent: Agent, id: WebTerminalId): Promise<'busy' | 'idle' | 'unknown'> {
    const activity = await this.terminal(agent, id).inspectActivity()
    return activity.state === 'idle' ? 'idle' : activity.state === 'unknown' ? 'unknown' : 'busy'
  }

  private owner(agent: Agent): OwnedSession {
    let owner = this.owners.get(agent.id)
    if (owner === undefined) {
      owner = { terminals: new Map(), pending: new Map(), allocations: new Map(), closedIds: new Set(), lifetime: new AbortController() }
      this.owners.set(agent.id, owner)
      const owned = owner
      agent.ctx.effect(() => async () => { await this.disposeOwner(agent.id, owned) }, 'terminal-controller.owner')
    }
    return owner
  }

  private disposeOwner(id: SessionId, owner: OwnedSession): Promise<void> {
    if (owner.cleanup !== undefined) return owner.cleanup
    owner.lifetime.abort(new Error('Terminal Session owner disposed'))
    owner.cleanup = (async () => {
      await Promise.allSettled(owner.pending.values())
      const results = await Promise.allSettled([
        ...[...owner.terminals.values()].map(terminal => terminal.dispose()),
        ...[...owner.allocations.values()].map(allocation => allocation.cleanup.dispose()),
      ])
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
      if (errors.length > 0) throw new AggregateError(errors, 'Session terminal cleanup failed')
      owner.terminals.clear()
      owner.allocations.clear()
      this.owners.delete(id)
      this.rosterChanged(id)
    })().catch((error: unknown) => { delete owner.cleanup; throw error })
    return owner.cleanup
  }

  private terminal(agent: Agent, id: WebTerminalId): BrowserTerminal {
    const terminal = this.owners.get(agent.id)?.terminals.get(id)
    if (terminal === undefined) throw new RemoteError('terminal/unavailable', 'Terminal no longer exists in this Session', {})
    this.requireOpen(this.owners.get(agent.id) as OwnedSession, id)
    return terminal
  }

  private requireOpen(owner: OwnedSession, id: WebTerminalId): void {
    if (owner.closedIds.has(id)) throw new RemoteError('terminal/unavailable', 'Terminal was closed in this Session', {})
  }

  private dimensions(cols: number, rows: number): void {
    if (!Number.isSafeInteger(cols) || cols < 2 || cols > this.config.maxCols
      || !Number.isSafeInteger(rows) || rows < 1 || rows > this.config.maxRows) throw new Error('Terminal dimensions exceed the configured limits')
  }

  private execution(agent: Agent): { subprocess: Context['subprocess']; sandboxPolicy: Context['sandboxPolicy']; workingDirectory: Context['workingDirectory'] } {
    // The Agent context selects execution providers but does not inject consumer services.
    const subprocess = agent.ctx.get('subprocess')
    const sandboxPolicy = agent.ctx.get('sandboxPolicy')
    if (subprocess === undefined || sandboxPolicy === undefined) throw new Error('The Session execution environment requires subprocess and sandbox policy providers')
    const workingDirectory = agent.ctx.get('workingDirectory')
    if (workingDirectory === undefined) throw new Error('The Session execution environment requires a working-directory provider')
    return { subprocess, sandboxPolicy, workingDirectory }
  }

  private captureAgentExecution(agent: Agent): AgentTerminalExecution {
    const { subprocess, workingDirectory, sandboxPolicy } = this.execution(agent)
    const fs = agent.ctx.get('fs')
    if (fs === undefined) throw new Error('Agent terminal allocation requires a filesystem provider.')
    const sandbox = agent.ctx.get('sandbox')
    const resolvePolicy = sandboxPolicy.resolve.bind(sandboxPolicy)
    const policyKey = agent.ctx[Context.isolate].sandboxPolicy
    const policyFiber = policyKey === undefined ? undefined : agent.ctx.reflect.store[policyKey]?.fiber
    const assertPolicy = (): void => {
      if (policyFiber === undefined || policyFiber.uid === null || policyFiber.state !== FiberState.ACTIVE) {
        throw new HarnessError('The captured file policy provider is unavailable. Open a new Agent terminal after the provider is available.', 'WORLD_PROVIDER_UNAVAILABLE')
      }
      policyFiber.assertActive()
    }
    return { fs, cwd: workingDirectory.get(agent.session), policy: { ...resolvePolicy({ session: agent.session }) },
      terminal: {
        terminalEnvironment: subprocess.terminalEnvironment.bind(subprocess),
        resolveExecutable: subprocess.resolveExecutable.bind(subprocess),
        spawnTerminal: subprocess.spawnTerminal.bind(subprocess),
        ...sandbox === undefined ? {} : { confine: sandbox.confine.bind(sandbox) },
        currentPolicy: () => { assertPolicy(); return resolvePolicy({ session: agent.session }) },
      },
    }
  }

  private async spawn(agent: Agent, owner: OwnedSession, request: TerminalCreateRequest, signal: AbortSignal,
    agentRequest?: AgentTerminalRequest, agentExecution?: AgentTerminalExecution): Promise<BrowserTerminal> {
    let subprocess: Context['subprocess'] | AgentTerminalExecution['terminal']
    let base: string
    if (agentExecution === undefined) {
      const userExecution = this.execution(agent)
      subprocess = userExecution.subprocess
      base = await userExecution.workingDirectory.ensure(agent, signal)
    } else {
      subprocess = agentExecution.terminal
      base = agentExecution.cwd
    }
    let cwd = base
    if (agentRequest?.cwd !== undefined) {
      const fs = agentExecution?.fs
      if (fs === undefined) throw new Error('Agent terminal directory resolution requires captured filesystem capability.')
      const target = await fs.resolve(agentRequest.cwd, { cwd: base, signal })
      if ((await fs.stat(target, signal))?.type !== 'directory') throw new Error('Agent terminal directory is unavailable.')
      cwd = fs.processPath(target)
    }
    const shell = request.shellPath === undefined
      ? await resolveShell(subprocess, this.config.shell, signal)
      : (await discoverShells(subprocess, this.config.shell, this.config.shellCandidates, signal))
        .find(candidate => candidate.path === request.shellPath)
    if (shell === undefined) throw new Error('Selected shell is not available in this execution environment')
    const policy = agentExecution?.policy
    let argv = [shell.path, ...shell.args]
    if (policy !== undefined && policy.mode !== 'danger-full-access') {
      const confine = agentExecution?.terminal.confine
      if (confine === undefined) throw new Error('Agent terminals require a captured sandbox provider for the current file policy.')
      argv = (await confine(argv, { ...policy, mode: policy.mode }, signal)).argv
    }
    const handle = await subprocess.spawnTerminal({
      argv, cwd, cols: request.cols, rows: request.rows,
      terminalType: 'xterm-256color', env: { DSH_SESSION_ID: agent.id },
      shellActivity: true,
      graceMs: this.config.disposeGraceMs, signal,
    })
    const info: WebTerminalInfo = {
      id: request.id, shell, title: agentRequest?.title ?? shell.name, cwd,
      ...policy === undefined ? {} : { origin: 'agent', control: 'agent', sandboxMode: policy.mode },
      cols: request.cols, rows: request.rows, state: 'running', exitCode: null,
    }
    try {
      signal.throwIfAborted()
      return new BrowserTerminal(handle, info, this.config.scrollback, this.config.maxBufferedBytes, () => {
        if (owner.terminals.has(request.id)) this.rosterChanged(agent.id)
      })
    } catch (error) {
      const cleanup = new TerminalRetention(this.config, handle.inspectActivity.bind(handle), async () => {
        owner.closedIds.add(request.id)
        await handle.terminate()
        owner.allocations.delete(request.id)
        this.rosterChanged(agent.id)
      }, (cleanupError) => { this.ctx.logger.error('Browser terminal allocation cleanup failed', cleanupError) })
      owner.allocations.set(request.id, {
        info: { ...info, state: 'failed', error: error instanceof Error ? error.message : String(error) }, cleanup,
      })
      try {
        await cleanup.close()
      } catch (cleanupError) {
        this.rosterChanged(agent.id)
        throw new AggregateError([error, cleanupError], 'Terminal allocation cleanup failed')
      }
      throw error
    }
  }
}

/** Browser terminal service plugin. */
export default TerminalController
