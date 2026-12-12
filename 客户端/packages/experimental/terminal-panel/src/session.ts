/** Rendered operation deltas and cooperative waits over one controller-owned terminal. */
import { AgentTerminalError } from '@deepseek-ai/dsh-api-terminal-controller'
import type { AgentTerminal, TerminalScreenMark } from '@deepseek-ai/dsh-api-terminal-controller'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { TextRetainer } from '@deepseek-ai/dsh-output-retention'
import type { TerminalBackendSession, TerminalReadRequest, TerminalSendOperation, TerminalSendRead, TerminalSendRequest,
  TerminalSendResult, TerminalSessionStatus, TerminalSignal, TerminalWaitReason } from '@deepseek-ai/dsh-terminal'
import type { Config } from './config.ts'

function status(terminal: AgentTerminal): TerminalSessionStatus {
  return terminal.info.state === 'running' ? { kind: 'running' } : { kind: 'exited', exitCode: terminal.info.exitCode, signal: null }
}

function requireControl(terminal: AgentTerminal): void {
  if (terminal.info.control !== 'agent') throw new AgentTerminalError('TERMINAL_USER_CONTROL', 'The user controls this terminal. Read it or open a new Agent terminal.')
}

function bounded(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const retainer = new TextRetainer({ kind: 'tail', maxBytes })
  retainer.push(text)
  return retainer.finish()
}

async function changedWithin(terminal: AgentTerminal, revision: number, delayMs: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const timer = new AbortController()
  const timeout = setTimeout(() => { timer.abort() }, Math.max(1, delayMs))
  try { await terminal.changed(revision, AbortSignal.any([signal, timer.signal])) }
  catch (error: unknown) { if (!timer.signal.aborted || signal.aborted) throw error }
  finally { clearTimeout(timeout) }
}

async function ready(terminal: AgentTerminal): Promise<boolean> {
  const foreground = await terminal.inspectForeground()
  return foreground !== undefined && (foreground.inputWaiting
    || (foreground.processGroupId !== 0 && foreground.processGroupId === terminal.pid))
}

/**
 * @param terminal - controller-owned shell.
 * @param config - startup bounds.
 * @param signal - unpublished setup cancellation.
 * @returns bounded actual startup output after positive readiness.
 */
export async function startup(terminal: AgentTerminal, config: Config, signal: AbortSignal): Promise<string> {
  const deadline = performance.now() + config.startupTimeoutMs
  let revision = terminal.revision
  let lastChange = performance.now()
  let nextProbe = lastChange
  for (;;) {
    signal.throwIfAborted()
    requireControl(terminal)
    if (terminal.info.state !== 'running') throw new HarnessError('The terminal exited during startup.', 'TERMINAL_STARTUP_FAILED')
    const now = performance.now()
    if (now >= deadline) throw new HarnessError('The terminal did not produce output and reach readiness before its startup deadline.', 'TERMINAL_STARTUP_TIMEOUT')
    const text = terminal.read({ offset: 0, count: Number.MAX_SAFE_INTEGER, maxBytes: config.maxReadBytes }).text
    if (text.length !== 0 && now - lastChange >= config.startupSilenceMs && now >= nextProbe) {
      nextProbe = now + config.probeIntervalMs
      const observed = revision
      const waiting = await ready(terminal)
      signal.throwIfAborted()
      if (waiting && terminal.revision === observed) { await terminal.drain(); requireControl(terminal); return text }
    }
    await changedWithin(terminal, revision, Math.min(config.probeIntervalMs, deadline - performance.now()), signal)
    if (terminal.revision !== revision) { revision = terminal.revision; lastChange = performance.now() }
  }
}

class OutputReader {
  private mark: TerminalScreenMark
  private lost = false
  constructor(private readonly terminal: AgentTerminal, private readonly maxBytes: number) { this.mark = terminal.mark() }
  consume(): TerminalSendRead {
    const rendered = this.mark.lines()
    const complete = rendered.lines.slice(0, -1)
    if (complete.length === 0 && !rendered.truncated) return { delta: '', truncated: false }
    this.mark.dispose()
    this.mark = this.terminal.mark()
    const result = bounded(complete.map(line => line + '\n').join(''), this.maxBytes)
    this.lost ||= result.truncated || rendered.truncated
    return { delta: result.text, truncated: this.lost }
  }
  remainder(): { text: string; truncated: boolean } {
    const rendered = this.mark.lines()
    const result = bounded(rendered.lines.join('\n'), this.maxBytes)
    return { text: result.text, truncated: this.lost || result.truncated || rendered.truncated }
  }
  dispose(): void { this.mark.dispose() }
}

class PanelSend implements TerminalSendOperation {
  readonly done: Promise<TerminalSendResult>
  private readonly stop = new AbortController()
  private reader: OutputReader | undefined
  private finished = false

  constructor(private readonly terminal: AgentTerminal, private readonly config: Config, request: TerminalSendRequest) {
    this.done = this.run(request).finally(() => { this.finished = true; this.reader?.dispose() })
  }

  readOutput(): TerminalSendRead { return this.finished || this.reader === undefined ? { delta: '', truncated: false } : this.reader.consume() }
  cancel(): boolean {
    if (this.finished) return false
    this.stop.abort(new HarnessError('Terminal wait cancelled; the process was not signalled.', 'ABORTED'))
    return true
  }

  private async run(request: TerminalSendRequest): Promise<TerminalSendResult> {
    const signal = AbortSignal.any([this.stop.signal, ...request.signal === undefined ? [] : [request.signal]])
    signal.throwIfAborted()
    await this.terminal.drain()
    requireControl(this.terminal)
    const reader = new OutputReader(this.terminal, this.config.maxReadBytes)
    this.reader = reader
    const input = request.text + (request.submit ? '\r' : '')
    if (input.length !== 0) await this.terminal.write(input, signal)
    const started = performance.now()
    let lastChange = started
    let nextProbe = started
    let revision = this.terminal.revision
    for (;;) {
      signal.throwIfAborted()
      requireControl(this.terminal)
      if (this.terminal.info.state === 'failed') throw new HarnessError('The terminal transport failed. Its last screen remains readable.', 'TERMINAL_UNAVAILABLE')
      if (this.terminal.info.state === 'exited') return this.result(reader, 'session_exit')
      const now = performance.now()
      if (now - started >= this.config.timeoutMs) return this.result(reader, 'timeout')
      if (now - lastChange >= this.config.promptSilenceMs && now >= nextProbe) {
        nextProbe = now + this.config.probeIntervalMs
        const observed = revision
        const waiting = await ready(this.terminal)
        signal.throwIfAborted()
        requireControl(this.terminal)
        if (waiting && this.terminal.revision === observed) return this.result(reader, 'stdin_read')
      }
      if (now - lastChange >= this.config.idleSilenceMs) return this.result(reader, 'inferred_idle')
      await changedWithin(this.terminal, revision,
        Math.min(this.config.probeIntervalMs, this.config.timeoutMs - (performance.now() - started)), signal)
      if (this.terminal.revision !== revision) { revision = this.terminal.revision; lastChange = performance.now() }
    }
  }

  private async result(reader: OutputReader, waitReason: TerminalWaitReason): Promise<TerminalSendResult> {
    await this.terminal.drain()
    requireControl(this.terminal)
    const result = reader.remainder()
    return { viewport: result.text, truncated: result.truncated, waitReason, sessionStatus: status(this.terminal) }
  }
}

/** Registry facade; controller Session and Host lifetimes remain the process owners after transfer. */
export class PanelSession implements TerminalBackendSession {
  motd = ''
  private active: PanelSend | undefined
  private released = false

  constructor(private readonly terminal: AgentTerminal, private readonly config: Config) {}
  get pid(): number { return this.terminal.pid }
  status(): TerminalSessionStatus { return status(this.terminal) }
  read(request: TerminalReadRequest) {
    return this.terminal.read({ offset: request.offset ?? 0, count: request.count ?? 500, maxBytes: this.config.maxReadBytes })
  }
  startSend(request: TerminalSendRequest): TerminalSendOperation {
    if (this.released) throw new HarnessError('Terminal backend has been released.', 'TERMINAL_UNAVAILABLE')
    requireControl(this.terminal)
    if (this.active !== undefined) throw new HarnessError('Terminal already has an active send.', 'SEND_ACTIVE')
    const operation = new PanelSend(this.terminal, this.config, request)
    this.active = operation
    const settled = (): void => { if (this.active === operation) this.active = undefined }
    void operation.done.then(settled, settled)
    return operation
  }
  async signal(signal: TerminalSignal) { return { delivered: true as const, targetPgid: await this.terminal.signal(signal) } }
  async close(_reason: string): Promise<void> {
    requireControl(this.terminal)
    await this.terminal.close()
    await this.release()
  }
  async dispose(_reason: string): Promise<void> {
    await this.release()
    if (this.terminal.info.control !== 'agent') return
    try { await this.terminal.close() }
    catch (error: unknown) {
      if (!(error instanceof AgentTerminalError) || error.code !== 'TERMINAL_USER_CONTROL') throw error
    }
  }
  private async release(): Promise<void> {
    this.released = true
    const operation = this.active
    if (operation === undefined) return
    operation.cancel()
    try { await operation.done }
    catch (error: unknown) {
      if (!(error instanceof HarnessError && error.code === 'ABORTED')
        && !(error instanceof AgentTerminalError && error.code === 'TERMINAL_USER_CONTROL')) throw error
    }
  }
}
