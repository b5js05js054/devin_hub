/** ACP session owned by one human command and local subprocess.
 * @module @deepseek-ai/dsh-subagent-acp/human-connection
 */
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream, PROTOCOL_VERSION, type ClientConnection } from '@agentclientprotocol/sdk'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import { disposeAcpChild } from './run.ts'
import { ReviewPermission } from './review-permission.ts'

const outputPrefix = 'Assistant: '

/** Failure with safe text for the human command result. */
export class SessionRefusal extends Error {}

/** Owns one connection, its active prompt and pending human permission request. */
export class HumanConnection {
  private readonly approval = new ReviewPermission()
  private readonly connection: ClientConnection
  private sessionId?: string
  private turn: { text: string; bytes: number } | undefined
  private report: CommandResult = { kind: 'success', text: 'Connecting.' }
  private disposal?: Promise<void>
  private bookmarkWrite?: Promise<void>

  constructor(
    private readonly child: SubprocessHandle,
    private readonly eofGraceMs: number,
    private readonly maxBytes: number,
    private readonly timeoutMs: number,
    private readonly onTeardownError: (error: unknown) => void,
  ) {
    if (!child.stdin || !child.stdout) throw new SessionRefusal('ACP requires piped input and output.')
    this.connection = client({ name: 'dsh-local-text-client' })
      .onNotification(methods.client.session.update, ({ params }) => {
        const turn = this.turn
        if (params.sessionId !== this.sessionId || !turn) return
        const update = params.update
        if (update.sessionUpdate === 'tool_call_update' || update.sessionUpdate === 'tool_call') {
          this.approval.withdraw(update.toolCallId)
        } else if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
          turn.bytes += Buffer.byteLength(update.content.text)
          if (turn.bytes <= this.maxBytes) turn.text += update.content.text
          else this.stop('The assistant response exceeds the configured byte limit. Resume to continue.')
        }
      })
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
        this.turn && params.sessionId === this.sessionId && !this.closed
          ? this.approval.request(params, signal, this.maxBytes)
          : { outcome: { outcome: 'cancelled' } })
      .connect(ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>))
    const lost = (): void => { this.stop('Connection lost. Resume and check the session before sending again.') }
    void child.done.then(lost, lost)
    void this.connection.closed.then(lost)
  }

  /** @returns whether this connection can no longer issue or approve requests. */
  get closed(): boolean { return this.disposal !== undefined || this.connection.signal.aborted }

  /** Start or restore a session after capability negotiation.
   * @param cwd - absolute working directory of the session.
   * @param bookmark - provider-owned session id previously issued to this parent.
   * @param saveNew - durably record a newly issued id for its owning parent.
   * @returns connection status once recovery or the new bookmark is durable.
   */
  async open(cwd: string, bookmark: string | undefined, saveNew: (sessionId: string) => Promise<void>): Promise<CommandResult> {
    const timer = this.deadline()
    try {
      const agent = this.connection.agent
      const hello = await agent.request(methods.agent.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
      if (hello.protocolVersion !== PROTOCOL_VERSION) throw new SessionRefusal('This assistant uses an incompatible ACP version.')
      let id = bookmark
      if (id === undefined) {
        const created = await agent.request(methods.agent.session.new, { cwd, mcpServers: [] })
        id = created.sessionId
        if (typeof id !== 'string' || !id.trim() || Buffer.byteLength(id) > 1024) throw new SessionRefusal('The assistant supplied an invalid session id.')
      } else {
        const capabilities = hello.agentCapabilities
        const request = { sessionId: id, cwd, mcpServers: [] }
        if (capabilities?.sessionCapabilities?.resume != null) await agent.request(methods.agent.session.resume, request)
        else if (capabilities?.loadSession === true) await agent.request(methods.agent.session.load, request)
        else throw new SessionRefusal('This assistant did not advertise session recovery. Start a new session explicitly.')
      }
      this.checkOpening()
      if (bookmark === undefined) {
        this.bookmarkWrite = saveNew(id)
        await this.bookmarkWrite
        this.checkOpening()
      }
      this.sessionId = id
      this.report = { kind: 'success', text: bookmark === undefined ? 'Connected.' : 'Resumed.' }
      return this.report
    } finally {
      delete this.bookmarkWrite
      clearTimeout(timer)
    }
  }

  /** Start a user turn. status returns the eventual answer or an outstanding approval.
   * @param text - literal text sent to the selected assistant.
   * @returns prompt admission or a refusal.
   */
  send(text: string): CommandResult {
    if (!this.sessionId || this.closed) return { kind: 'error', text: 'Connect or resume first.' }
    if (this.turn) return { kind: 'error', text: 'A message is already pending.' }
    if (Buffer.byteLength(text) > this.maxBytes) return { kind: 'error', text: 'Message exceeds the configured byte limit.' }
    const turn = { text: '', bytes: Buffer.byteLength(outputPrefix) }
    this.turn = turn
    this.report = { kind: 'success', text: 'Waiting for the assistant.' }
    const timer = this.deadline()
    void this.connection.agent.request(methods.agent.session.prompt, {
      sessionId: this.sessionId, prompt: [{ type: 'text', text }],
    }).then(({ stopReason }) => {
      if (this.turn !== turn) return
      this.approval.withdraw()
      this.turn = undefined
      this.report = stopReason === 'end_turn' && turn.bytes <= this.maxBytes
        ? { kind: 'success', text: outputPrefix + turn.text }
        : { kind: 'error', text: 'The assistant did not complete this message.' }
    }, () => { this.stop('Prompt delivery failed. Resume and check the session before sending again.') })
      .finally(() => { clearTimeout(timer) })
    return { kind: 'success', text: 'Message sent.' }
  }

  /** @returns the active prompt or its most recent outcome. */
  status(): CommandResult {
    const detail = this.closed ? undefined : this.approval.display()
    return detail === undefined ? this.report : { kind: 'success', text: detail }
  }

  /** Settle a displayed permission request on this connection.
   * @param id - local one-time request token.
   * @param approve - the decision selected by the human.
   * @returns whether the request accepted this decision.
   */
  decide(id: string, approve: boolean): CommandResult {
    return !this.closed && this.approval.decide(id, approve)
      ? { kind: 'success', text: 'Decision recorded.' }
      : { kind: 'error', text: 'Approval expired or belongs to another request. Check status.' }
  }

  private checkOpening(): void {
    if (this.closed) throw new SessionRefusal('Connection closed during setup. Check the saved session with resume.')
  }

  private deadline(): NodeJS.Timeout {
    return setTimeout(() => { this.stop('The ACP operation expired. Resume and check the session.') }, this.timeoutMs)
  }

  private stop(message: string): void {
    if (this.disposal) return
    this.report = { kind: 'error', text: message }
    void this.close().catch(this.onTeardownError)
  }

  /** Send best-effort ACP cancellation and await the managed process range.
   * @returns the shared teardown promise.
   */
  close(): Promise<void> {
    if (this.disposal) return this.disposal
    const cancel = this.turn && this.sessionId && !this.connection.signal.aborted
      ? this.connection.agent.notify(methods.agent.session.cancel, { sessionId: this.sessionId }) : undefined
    void cancel?.catch(() => { /* The managed range is reaped even when the peer cannot accept cancellation. */ })
    this.turn = undefined
    this.approval.withdraw()
    // The SDK queues notifications. Give cancellation a write opportunity before closing its queue.
    const bookmarkSettled = this.bookmarkWrite?.catch(() => { /* The opening command reports a failed save. */ })
    this.disposal = new Promise<void>(resolve => setImmediate(resolve)).then(async () => {
      this.connection.close()
      try { await disposeAcpChild(this.child, this.eofGraceMs) } finally { await bookmarkSettled }
    })
    return this.disposal
  }
}
