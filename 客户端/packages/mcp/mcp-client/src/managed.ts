/** One operator-owned HTTP connection. Each new generation cancels work owned by its predecessor. */
import { type Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { OperatorSession } from './operator-session.ts'
import { LocalOAuth, localEndpoint, localFetch } from './local-oauth.ts'
import type { McpConnectionInput, McpConnectionView, McpPreview, McpPrompt } from './types.ts'

interface Generation {
  controller: AbortController
  client: Client
  session: OperatorSession
  id: number
  started: Promise<void>
  ready?: Promise<void>
}

/** Human-only MCP session, scoped to its Host service lifetime. */
export class ManagedConnection {
  private active: Generation | undefined
  private nextGeneration = 0
  private intent = 0
  private state: McpConnectionView = { generation: 0, phase: 'disconnected', endpoint: '', clientId: '', prompts: false, promptRevision: 0 }
  private closing: Promise<void> = Promise.resolve()
  private revoking: Promise<boolean> | undefined
  private readonly lifetime = new AbortController()
  constructor(
    private readonly credentials: CredentialProvider,
    saved?: McpConnectionInput,
    private readonly save?: (options: McpConnectionInput) => Promise<void>,
  ) {
    if (saved) this.state = { ...this.state, ...saved }
  }

  /** Read safe connection state, including the authorization URL only during consent.
   * @returns Current status for the settings page.
   */
  view(): McpConnectionView { return { ...this.state, promptRevision: this.active?.session.revision ?? 0,
    ...this.active?.session.taskSupport,
    ...(this.active?.session.input.root && { root: this.active.session.input.root }),
    ...(this.active?.session.input.question && { question: this.active.session.input.question }),
    subscriptions: !!this.active?.client.getServerCapabilities()?.resources?.subscribe,
    ...(this.active?.session.subscriptionView && { subscription: this.active.session.subscriptionView }) } }

  /** Resolve only the current, successfully negotiated generation for an operator command.
   * @param generation Generation shown on the settings form.
   * @returns Its connected operator session.
   */
  session(generation: number): OperatorSession {
    if (!this.active || this.active.id !== generation || this.state.phase !== 'connected') throw new Error('stale-generation')
    return this.active.session
  }

  /** List the templates available to this caller.
   * @param generation Connected generation displayed in settings.
   * @param signal Caller lifetime.
   * @returns The current catalog.
   */
  async prompts(generation: number, signal: AbortSignal): Promise<McpPrompt[]> { return this.session(generation).prompts(signal) }
  /** Prepare an attributed template for explicit admission.
   * @param generation Connected generation displayed in settings.
   * @param name Selected template.
   * @param args Values entered by the operator.
   * @param signal Caller lifetime.
   * @returns A single-use preview.
   */
  async preview(generation: number, name: string, args: Record<string, string>, signal: AbortSignal): Promise<McpPreview> {
    return this.session(generation).preview(name, args, signal)
  }
  /** Consume a preview from the connected generation.
   * @param generation Generation that produced the preview.
   * @param id Preview id presented at confirmation.
   * @returns The exact reviewed text.
   */
  takePreview(generation: number, id: string): string { return this.session(generation).takePreview(id) }

  /** Connect to the endpoint explicitly chosen by the operator.
   * @param input Endpoint and pre-registered public OAuth client id.
   * @param signal Cancellation of this settings operation.
   * @returns Status after negotiation or the start of consent.
   */
  connect(input: McpConnectionInput, signal: AbortSignal): Promise<McpConnectionView> {
    return this.open(input, signal, true)
  }

  private async open(input: McpConnectionInput, signal: AbortSignal, allowRecovery: boolean): Promise<McpConnectionView> {
    signal.throwIfAborted()
    const endpoint = localEndpoint(input.endpoint)
    if (!/^[A-Za-z0-9._~-]{0,256}$/.test(input.clientId)) throw new Error('invalid-client')
    if (this.lifetime.signal.aborted || this.revoking || this.active) throw new Error('connection-busy')
    const controller = new AbortController()
    const session = new OperatorSession(endpoint.href, controller.signal)
    const { client } = session
    const started = Promise.withResolvers<void>()
    const previousClose = this.closing
    const intent = ++this.intent
    const generation: Generation = { controller, client, session, started: started.promise, id: ++this.nextGeneration }
    this.active = generation
    this.state = { generation: generation.id, phase: 'connecting', endpoint: endpoint.href, clientId: input.clientId, promptRevision: 0, prompts: false }
    const abort = () => { if (this.active === generation) void this.disconnect() }
    signal.addEventListener('abort', abort, { once: true })
    const auth = input.clientId ? new LocalOAuth(this.credentials, endpoint, input.clientId, controller.signal) : undefined
    const fetch = auth?.fetch ?? localFetch(endpoint, controller.signal)
    const lost = () => {
      if (this.active !== generation || this.state.phase !== 'connected') return
      void this.closeGeneration().then(async () => {
        if (allowRecovery && this.intent === intent && !this.lifetime.signal.aborted && !this.revoking) {
          try { await this.open(input, new AbortController().signal, false) }
          catch { /* The replacement generation publishes the failed negotiation. */ }
        }
      })
    }
    const transportFetch: typeof fetch = async (request, init) => {
      try { return await fetch(request, init) } catch (error) {
        if (error instanceof TypeError && !controller.signal.aborted && !init?.signal?.aborted) lost()
        throw error
      }
    }
    const negotiate = async () => {
      controller.signal.throwIfAborted()
      const transport = new StreamableHTTPClientTransport(endpoint, { fetch: transportFetch,
        ...(auth && { authProvider: auth }), onInsufficientScope: 'throw' })
      await client.connect(transport, { signal: controller.signal })
      controller.signal.throwIfAborted()
      client.onclose = lost
      this.state = { generation: generation.id, phase: 'connected', endpoint: endpoint.href, clientId: input.clientId, promptRevision: 0, prompts: !!client.getServerCapabilities()?.prompts }
    }
    const fail = () => {
      if (this.active !== generation) return
      this.active = undefined
      controller.abort()
      const { authorizationUrl: _url, ...safe } = this.state
      this.state = { ...safe, phase: 'failed' }
      this.closing = client.close().catch(() => undefined)
    }
    try {
      await previousClose
      controller.signal.throwIfAborted()
      if (allowRecovery && this.save) {
        await this.save({ endpoint: endpoint.href, clientId: input.clientId })
        controller.signal.throwIfAborted()
      }
      if (auth && !await auth.token()) {
        const consent = await auth.authorize()
        controller.signal.throwIfAborted()
        this.state = { ...this.state, phase: 'authorization', authorizationUrl: consent.url }
        generation.ready = consent.done.then(negotiate).catch(fail)
      } else {
        generation.ready = negotiate()
        await generation.ready
      }
      return this.view()
    } catch {
      fail()
      throw new Error('connection-failed')
    } finally { started.resolve(); signal.removeEventListener('abort', abort) }
  }

  /** Invalidate user actions and close the current client and callback listener. */
  disconnect(): Promise<void> {
    this.intent++
    return this.closeGeneration()
  }

  private async closeGeneration(): Promise<void> {
    const generation = this.active
    if (!generation) { await this.closing; return }
    this.active = undefined
    generation.controller.abort()
    const { authorizationUrl: _url, ...safe } = this.state
    this.state = { ...safe, phase: 'disconnected' }
    this.closing = Promise.allSettled([generation.client.close(), generation.started.then(() => generation.ready)]).then(() => undefined)
    await this.closing
  }

  /** Stop the connection and remove its grant, reporting an unconfirmed remote revocation.
   * @returns True when all server-side revocations were confirmed.
   */
  async revoke(): Promise<boolean> {
    if (this.revoking || this.lifetime.signal.aborted) throw new Error('connection-busy')
    const { endpoint, clientId } = this.state
    this.revoking = this.disconnect().then(() => {
      if (!clientId) return true
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(60_000)])
      return new LocalOAuth(this.credentials, localEndpoint(endpoint), clientId, signal).revoke()
    })
    try { return await this.revoking } finally { this.revoking = undefined }
  }

  /** Close the session and finish removing any grant being revoked before releasing the credential provider. */
  async dispose(): Promise<void> {
    this.lifetime.abort()
    await Promise.all([this.disconnect(), this.revoking])
  }
}
