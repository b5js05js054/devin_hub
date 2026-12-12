/** Physical transports and plain results exposed by the real Host fixture. */

/** Deployment choices for one isolated Host activation. */
export interface RemoteHostOptions {
  readonly trusted?: boolean
  readonly ticketLifetimeMs?: number
  readonly token?: boolean
}

/** Actual anonymous pairing HTTP response, including its credential Cookie when issued. */
export interface PairingHttpResponse {
  readonly status: number
  readonly cookie: string | undefined
  readonly body: string
}

/** Host operations available without exposing its Cordis services or peer identities. */
export interface RemoteHostTransport {
  /** Result codec mode read from the registered Host status descriptor. */
  readonly statusDescriptorMode: string | undefined

  /**
   * Send an owner RPC through the real Connection shared Fetch handler.
   * @param input - route resolved against the fixture Host.
   * @param init - physical request options.
   * @returns the real Connection response.
   */
  fetch(input: string | URL, init: RequestInit): Promise<Response>

  /**
   * Open the real Gateway stream for the fixture owner.
   * @param endpoint - generated Remote endpoint.
   * @param payload - decoded carrier payload.
   * @param signal - logical-stream cancellation.
   * @param uplink - optional Client-to-Host stream items.
   * @returns the Gateway's validated stream values.
   */
  openStream(endpoint: string, payload: unknown, signal: AbortSignal, uplink?: AsyncIterable<unknown>): AsyncIterable<unknown>

  /**
   * Send an anonymous applicant request to the actual HTTP listener.
   * @param path - anonymous pairing route.
   * @param body - request bytes encoded as text.
   * @param type - request media type; defaults to JSON.
   * @returns status, response text, and the first Cookie pair.
   */
  send(path: string, body: string, type?: string): Promise<PairingHttpResponse>

  /** @returns after the Host fiber and its resources finish disposal; the caller owns its directory. */
  dispose(): Promise<void>
}
