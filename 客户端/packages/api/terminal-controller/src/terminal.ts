/** One PTY, a bounded terminal emulator and its detachable browser followers. */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { RemoteError, remoteErrorOf, type RemoteUplinkWindow } from '@deepseek-ai/dsh-typert-protocol'
import type { Terminal as HeadlessTerminal } from '@xterm/headless'
import type { SerializeAddon as Serializer } from '@xterm/addon-serialize'
import type { SubprocessTerminalHandle, SubprocessTerminalSignal } from '@deepseek-ai/dsh-subprocess'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'
import { TerminalFollower } from './stream.ts'
import { TerminalRetention, type TerminalRetentionPolicy } from './retention.ts'
import type { TerminalEnvironment, TerminalInput, TerminalFrame, TerminalRetentionFrame, TerminalScreenPage, TerminalScreenRequest, WebTerminalInfo } from './types.ts'
import type { TerminalScreenMark } from './host-types.ts'

const requireHeadless = createLazyRequire<typeof import('@xterm/headless')>('@xterm/headless', import.meta.url)
const requireSerialize = createLazyRequire<typeof import('@xterm/addon-serialize')>('@xterm/addon-serialize', import.meta.url)

/** Refuses Agent mutations after human takeover, policy changes or closure. */
export class AgentTerminalError extends HarnessError {
  constructor(code: 'TERMINAL_USER_CONTROL' | 'TERMINAL_POLICY_CHANGED' | 'TERMINAL_UNAVAILABLE', message: string) {
    super(message, code)
    this.name = 'AgentTerminalError'
  }
}

/** Process lifetime is independent of follower and component lifetimes. */
export class BrowserTerminal {
  private readonly screen: HeadlessTerminal
  private readonly serializer: Serializer
  private readonly followers = new Set<TerminalFollower>()
  private sequence = 0
  private operations: Promise<unknown> = Promise.resolve()
  private readonly drained: Promise<void>
  /** Provider completion precedes output drainage and the published exit state. */
  private exited = false
  private closing: Promise<void> | undefined
  private retention: TerminalRetention | undefined
  private controller: TerminalFollower | undefined
  private changes = 0
  private readonly waiters = new Set<() => void>()
  private agentClosing = false
  private screenDisposed = false
  private publishedInfo: WebTerminalInfo

  /**
   * @param handle - allocated terminal process range.
   * @param info - initial metadata.
   * @param scrollback - maximum retained scrollback rows.
   * @param maxBufferedBytes - per-follower queue cap.
   */
  constructor(
    private readonly handle: SubprocessTerminalHandle,
    public info: WebTerminalInfo,
    scrollback: number,
    private readonly maxBufferedBytes: number,
    private readonly metadataChanged: () => void = () => {},
  ) {
    this.publishedInfo = info
    const { Terminal } = requireHeadless()
    const { SerializeAddon } = requireSerialize()
    this.screen = new Terminal({ cols: info.cols, rows: info.rows, scrollback, allowProposedApi: true })
    this.serializer = new SerializeAddon()
    this.screen.loadAddon(this.serializer)
    this.drained = this.consume()
  }

  /**
   * Start monitoring after this allocation is committed to its Session owner.
   * @param policy - validated Host timing policy.
   * @param closing - closes the id before any asynchronous termination.
   * @param closed - removes the exact successfully terminated owner record.
   * @param failed - diagnostic sink for background cleanup failure.
   */
  monitor(policy: TerminalRetentionPolicy, closing: () => void, closed: () => void, failed: (error: unknown) => void): void {
    this.retention = new TerminalRetention(policy, () => this.handle.inspectActivity(), async () => {
      closing()
      await this.closeProcess()
      closed()
    }, failed)
  }

  /**
   * Retain this committed process independently of output attachment.
   * @param signal - physical window stream lifetime.
   * @returns its hold acknowledgement and lifetime.
   */
  retain(signal: AbortSignal): AsyncIterable<TerminalRetentionFrame> {
    if (this.retention === undefined) throw new Error('Terminal has not been committed')
    return this.retention.retain(signal)
  }

  /**
   * Attach with exclusive input control; older attachments keep receiving output.
   * @param input - Gateway-decoded commands; returning its iterator must interrupt pending reads.
   * @param limits - input byte and PTY dimension limits validated at the Remote boundary.
   * @param signal - attachment cancellation; never terminates the process.
   * @param inputWindow - carrier frame capacity; absent for a carrier without an encoded-frame inbox limit.
   * @returns a screen baseline, output, per-attachment state and ordered command acknowledgements.
   */
  async *attach(input: AsyncIterable<TerminalInput>, limits: Pick<TerminalEnvironment, 'maxInputBytes' | 'maxCols' | 'maxRows'>, signal: AbortSignal, inputWindow?: RemoteUplinkWindow): AsyncIterable<TerminalFrame> {
    signal.throwIfAborted()
    const follower = new TerminalFollower(this.maxBufferedBytes)
    const baseline = await this.enqueue(() => {
      signal.throwIfAborted()
      this.controller = follower
      this.broadcastState()
      const snapshot: TerminalFrame = { type: 'snapshot', sequence: this.sequence, screen: this.serializer.serialize(), info: this.info, writable: this.writable(follower), ...inputWindow === undefined ? {} : { inputWindow } }
      this.followers.add(follower)
      return snapshot
    })
    const uplink = input[Symbol.asyncIterator]()
    const commands = this.consumeInput(uplink, follower, limits, signal).catch((error: unknown) => {
      follower.fail(error instanceof Error ? error : new Error(String(error)))
    })
    try {
      yield baseline
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
      follower.close()
      if (this.controller === follower) {
        this.controller = undefined
        this.broadcastState()
      }
      // Gateway's uplink return wakes pending reads before attachment cleanup joins the input pump.
      await uplink.return?.()
      await commands
    }
  }

  /** Process identity of this retained shell. */
  get pid(): number { return this.handle.pid }

  /** Output and control revision, independent of browser attachment sequence. */
  get revision(): number { return this.changes }

  /** @param revision - last observed counter. @param signal - observation cancellation. @returns after output or control changes. */
  changed(revision: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (revision !== this.changes) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const cleanup = (): void => { this.waiters.delete(wake); signal.removeEventListener('abort', abort) }
      const wake = (): void => { cleanup(); resolve() }
      const abort = (): void => {
        cleanup()
        const reason: unknown = signal.reason
        reject(reason instanceof Error ? reason : new Error(String(reason), { cause: reason }))
      }
      this.waiters.add(wake)
      signal.addEventListener('abort', abort, { once: true })
      if (revision !== this.changes) wake()
    })
  }

  /** @returns after previously queued screen operations finish. */
  async drain(): Promise<void> { await this.operations }

  /** @param request - newest-relative line and UTF-8 byte bounds. @returns rendered text without escape sequences. */
  read(request: TerminalScreenRequest): TerminalScreenPage {
    const { offset, count, maxBytes } = request
    if (![offset, count, maxBytes].every(Number.isSafeInteger) || offset < 0 || count < 1 || maxBytes < 1) {
      throw new RangeError('Terminal read requires nonnegative offset and positive count and maxBytes.')
    }
    const buffer = this.screen.buffer.active
    const lines: string[] = []
    for (let row = 0; row < buffer.length; row++) {
      const line = buffer.getLine(row)
      if (line === undefined) continue
      const text = line.translateToString(true)
      const previous = lines.at(-1)
      if (line.isWrapped && previous !== undefined) lines[lines.length - 1] = previous + text
      else lines.push(text)
    }
    while (lines.at(-1) === '') lines.pop()
    const end = Math.max(0, lines.length - offset)
    const begin = Math.max(0, end - count)
    const text = lines.slice(begin, end).join('\n')
    const bytes = Buffer.from(text)
    let byteStart = Math.max(0, bytes.length - maxBytes)
    while (byteStart < bytes.length && ((bytes[byteStart] ?? 0) & 0xc0) === 0x80) byteStart++
    const retained = bytes.subarray(byteStart).toString()
    return { text: retained, totalLines: lines.length, lineBegin: lines.length - end,
      lineEnd: lines.length - begin, truncated: byteStart !== 0 }
  }

  /** @returns a Host-owned rendered-output position. */
  markScreen(): TerminalScreenMark {
    this.requireScreen()
    const buffer = this.screen.buffer.active
    let first = buffer.baseY + buffer.cursorY
    while (first > 0 && buffer.getLine(first)?.isWrapped === true) first--
    const kind = buffer.type
    const marker = this.screen.registerMarker(first - buffer.baseY - buffer.cursorY)
    let released = false
    return {
      lines: () => {
        this.requireScreen()
        if (released) throw new AgentTerminalError('TERMINAL_UNAVAILABLE', 'The terminal output mark was released.')
        const active = this.screen.buffer.active
        const lost = marker?.isDisposed === true
        const start = active.type !== kind || marker === undefined || lost ? 0 : marker.line
        let end = Math.max(start, active.baseY + active.cursorY)
        for (let row = active.length - 1; row > end; row--) {
          if ((active.getLine(row)?.translateToString(true).length ?? 0) !== 0) { end = row; break }
        }
        const lines: string[] = []
        for (let row = start; row <= end; row++) {
          const line = active.getLine(row)
          if (line === undefined) continue
          const text = line.translateToString(true)
          const previous = lines.at(-1)
          if (line.isWrapped && previous !== undefined) lines[lines.length - 1] = previous + text
          else lines.push(text)
        }
        return { lines, truncated: lost || active.type !== kind }
      },
      dispose: () => { released = true; marker?.dispose() },
    }
  }

  private requireScreen(): void {
    if (this.screenDisposed) throw new AgentTerminalError('TERMINAL_UNAVAILABLE', 'The terminal screen was released.')
  }

  /**
   * @param data - literal input.
   * @param signal - cancellation.
   * @param policy - current-policy check.
   * @returns after provider acceptance.
   */
  agentWrite(data: string, signal: AbortSignal, policy: () => void): Promise<void> {
    return this.enqueue(async () => {
      signal.throwIfAborted()
      this.requireAgentControl()
      policy()
      this.retention?.invalidate()
      await this.handle.write(data)
    })
  }

  /** @returns provider foreground facts, without sending input. */
  inspectForeground() { return this.handle.inspectForeground() }

  /** @returns provider shell activity without changing control. */
  inspectActivity() { return this.handle.inspectActivity() }

  /** @param signal - foreground-group signal. @returns group accepted by the provider, after takeover authorization. */
  agentSignal(signal: SubprocessTerminalSignal, policy: () => void = () => {}): Promise<number> {
    return this.enqueue(() => { this.requireAgentControl(); policy(); return this.handle.signalForeground(signal) })
  }

  /** @returns after authorized process cleanup; the close decision shares the human input queue. */
  async agentClose(policy: () => void = () => {}): Promise<void> {
    await this.enqueue(() => { this.requireAgentControl(); policy(); this.agentClosing = true; this.broadcastState() })
    try { await this.close() } catch (error) { this.agentClosing = false; this.broadcastState(); throw error }
  }

  private requireAgentControl(): void {
    if (this.info.control !== 'agent') {
      throw new AgentTerminalError('TERMINAL_USER_CONTROL', 'The user controls this terminal. Read it or open a new Agent terminal.')
    }
    if (this.agentClosing || this.exited || this.closing !== undefined || this.info.state !== 'running') {
      throw new AgentTerminalError('TERMINAL_UNAVAILABLE', 'The terminal is no longer running.')
    }
  }

  private changedNow(): void {
    this.changes++
    for (const wake of [...this.waiters]) wake()
  }

  private async consumeInput(input: AsyncIterator<TerminalInput>, follower: TerminalFollower, limits: Pick<TerminalEnvironment, 'maxInputBytes' | 'maxCols' | 'maxRows'>, signal: AbortSignal): Promise<void> {
    let sequence = 0
    while (true) {
      const next = await input.next()
      if (next.done === true || signal.aborted || !follower.active) return
      const command = next.value
      if (!Number.isSafeInteger(command.sequence) || command.sequence !== ++sequence) throw new Error('Terminal input sequence has a gap')
      try {
        await this.enqueue(async () => {
          signal.throwIfAborted()
          this.requireController(follower)
          switch (command.type) {
            case 'write':
              if (Buffer.byteLength(command.data, 'utf8') > limits.maxInputBytes) throw new Error('Terminal input exceeds the configured limit')
              if (command.data.length !== 0 && this.info.control === 'agent') {
                this.info = { ...this.info, control: 'user' }
                this.broadcastState()
              }
              this.retention?.invalidate()
              await this.handle.write(command.data)
              break
            case 'resize':
              if (!Number.isSafeInteger(command.cols) || command.cols < 2 || command.cols > limits.maxCols
                || !Number.isSafeInteger(command.rows) || command.rows < 1 || command.rows > limits.maxRows) throw new Error('Terminal dimensions exceed the configured limits')
              await this.handle.resize(command.cols, command.rows)
              this.screen.resize(command.cols, command.rows)
              this.info = { ...this.info, cols: command.cols, rows: command.rows }
              this.broadcastState()
              break
            /* v8 ignore next -- the Gateway codec validates this closed union. */
            default: assertNever(command)
          }
        })
        follower.push({ type: 'ack', sequence })
      } catch (error) {
        const failure = remoteErrorOf(error)
        if (failure?.code === 'terminal/control-unavailable') {
          follower.push({ type: 'ack', sequence, refusal: failure.details.reason })
        } else if (this.exited) {
          follower.push({ type: 'ack', sequence, refusal: 'not-running' })
        } else throw error
      }
    }
  }

  private writable(follower: TerminalFollower): boolean {
    return !this.exited && !this.agentClosing && this.closing === undefined && this.info.state === 'running' && this.controller === follower
  }

  private broadcastState(): void {
    this.changedNow()
    if (this.publishedInfo !== this.info) { this.publishedInfo = this.info; this.metadataChanged() }
    for (const follower of this.followers) follower.push({ type: 'state', info: this.info, writable: this.writable(follower) })
  }

  /**
   * Publish a display name to every attached view.
   * @param title - validated user title.
   */
  rename(title: string): void {
    this.info = { ...this.info, title }
    this.broadcastState()
  }

  /**
   * Terminate the complete provider-owned process range before releasing its screen.
   * @returns after process cleanup and final output drainage; failures remain retryable.
   */
  close(): Promise<void> {
    return this.retention?.close() ?? this.closeProcess()
  }

  /**
   * Stop unattended cleanup scheduling and await final process cleanup.
   * @returns after terminal and monitor quiescence.
   */
  dispose(): Promise<void> { return this.retention?.dispose() ?? this.closeProcess() }

  private closeProcess(): Promise<void> {
    if (this.closing !== undefined) return this.closing
    this.closing = (async () => {
      await this.handle.terminate()
      await this.drained
      for (const follower of this.followers) follower.finish()
      this.followers.clear()
      this.screenDisposed = true
      this.screen.dispose()
    })().catch((error: unknown) => { this.closing = undefined; throw error })
    return this.closing
  }

  private requireController(follower: TerminalFollower): void {
    if (this.exited || this.agentClosing || this.closing !== undefined || this.info.state !== 'running') throw new RemoteError('terminal/control-unavailable', 'Terminal is not running', { reason: 'not-running' })
    if (this.controller !== follower || !follower.active) throw new RemoteError('terminal/control-unavailable', 'Terminal input is controlled by another attachment', { reason: 'read-only' })
  }

  private broadcast(frame: TerminalFrame): void {
    for (const follower of this.followers) follower.push(frame)
  }

  private enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
    const pending = this.operations.then(operation)
    this.operations = pending.catch(() => { /* The caller owns this operation's failure; later cleanup must still run. */ })
    return pending
  }

  private async consume(): Promise<void> {
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
    const outcome = this.handle.done.then((value) => { this.exited = true; return { value } }, (error: unknown) => ({ error }))
    try {
      for await (const chunk of this.handle.output) {
        // Node Readable's iterator is untyped; this provider explicitly emits Buffer chunks.
        const data = decoder.decode(chunk as Buffer, { stream: true })
        await this.output(data)
      }
      await this.output(decoder.decode())
      const result = await outcome
      if ('error' in result) throw result.error
      this.info = { ...this.info, state: 'exited', exitCode: result.value.exitCode }
    } catch (error) {
      this.info = { ...this.info, state: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
    this.broadcastState()
  }

  private async output(data: string): Promise<void> {
    if (data.length === 0) return
    await this.enqueue(async () => {
      await new Promise<void>((resolve) => { this.screen.write(data, resolve) })
      this.broadcast({ type: 'output', sequence: ++this.sequence, data })
      this.changedNow()
    })
  }
}
