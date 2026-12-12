/** Host authentication interfaces shared by transports and credential providers. */
import type { PeerScope, Principal } from '@deepseek-ai/dsh-typert-protocol'

/** Construction options without importing the Host Peer implementation. */
export interface PeerOptions {
  /** Identity fixed for the Peer's lifetime. */
  readonly principal: Principal
  /** Omission permits answering forwarded interactions. */
  readonly interactions?: 'answer' | 'none'
}

/** Credential use that controls browser configuration delivery without changing Peer authority. */
export type AuthenticationPurpose = 'browser' | 'api'

/** Accepted identity; omission retains browser-purpose compatibility for existing verifiers. */
export interface AuthenticationIdentity {
  readonly peer: PeerScope
  readonly purpose?: AuthenticationPurpose
}

/** Browser-safe description of Host verification operations. */
export interface AuthenticationRegistry {
  /**
   * Register one scope-owned verifier.
   * @param provider - credential verifier and its admitted Peer.
   * @returns disposer removing this verifier.
   */
  register(provider: AuthenticationProvider): () => Promise<void>
  /**
   * Read identity without applying source policy.
   * @param request - transport request with credentials.
   * @returns the accepted Peer and credential purpose, defaulting to browser, or an unauthenticated refusal.
   */
  authenticate(request: AuthenticationRequest): AuthenticationIdentity | { rejection: 401 }
  /**
   * Create a Peer with the reading scope's lifetime.
   * @param options - fixed identity and interaction policy.
   * @returns independently disposable Peer.
   */
  createPeer(options: PeerOptions): PeerScope
}

/** Request data supplied by a carrier, before any credential is trusted. */
export interface AuthenticationRequest {
  readonly headers: Headers | Readonly<Record<string, string | readonly string[] | undefined>>
  readonly method?: string | undefined
  readonly url?: string | undefined
  readonly signal?: AbortSignal
  readonly socket?: { readonly destroyed: boolean }
}
/** Narrow response operations used by general token exchange. */
export interface AuthenticationResponse {
  writeHead(status: number, headers?: Readonly<Record<string, string>>): unknown
  end(body?: string): unknown
}
/** A verifier owns its secrets and returns an already-created live Peer. */
export interface AuthenticationProvider {
  /**
   * Verify this request without modifying the response.
   * @param request - current request headers and lifetime.
   * @returns a live Peer or identity with its purpose; a bare Peer defaults to browser. Undefined refuses this verifier.
   */
  authenticate(request: AuthenticationRequest): PeerScope | AuthenticationIdentity | undefined
}
