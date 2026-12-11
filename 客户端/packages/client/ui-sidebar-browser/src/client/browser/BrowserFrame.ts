/** Carrier-neutral page navigation and observable state. */
import type { AgentBrowserStatus, LocalDebugReply, LocalDebugRequest } from '@deepseek-ai/dsh-browser-use'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type { BrowserTarget } from './url.ts'

/** A loading failure, optionally carrying the underlying browser's diagnostic. */
export interface BrowserLoadError {
  readonly code: number | undefined
  readonly description: string | undefined
}

/** State consumed by common browser chrome, without DOM or carrier identifiers. */
export interface BrowserFrameState {
  readonly target: BrowserTarget | undefined
  readonly address: 'empty' | 'requested' | 'observed' | 'unknown'
  /** The carrier exposes a lease-scoped Chromium debugger. */
  readonly debugAvailable?: boolean
  /** Changes before top-level guest navigation to clear displayed private evidence. */
  readonly documentRevision?: number
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly error: BrowserLoadError | undefined
  /** Undefined when this provider does not expose a sandbox control. */
  readonly sandboxEnabled: boolean | undefined
  /** The provider supplies authorization, stop, execution and live status operations. */
  readonly agentAvailable?: boolean
  /** A current guest is attached and ready for an explicit grant. */
  readonly agentReady?: boolean
  readonly agentState?: 'unbound' | 'active' | 'stopped'
  readonly agentSessionId?: SessionId
}

/** Optional iframe policy control, not an Electron process-sandbox switch. */
export interface BrowserSandboxControl {
  /** @param enabled - whether the provider's embedding sandbox is enforced. */
  setEnabled(enabled: boolean): void
}

/** Navigation owns page lifetime; mounting and hiding belong to BrowserPresentation. */
export interface BrowserFrame extends HostObservable<BrowserFrameState> {
  readonly sandbox?: BrowserSandboxControl
  /** @param request - user gesture on this frame. @returns current evidence or a typed failure. */
  debug?(request: LocalDebugRequest): Promise<LocalDebugReply>
  /** @param sessionId - owning Session explicitly granted the page. @returns the active grant after provider confirmation. */
  authorizeAgent?(sessionId: SessionId): Promise<AgentBrowserStatus>
  /** @returns the stopped grant after owned commands have quiesced. */
  stopAgent?(): Promise<AgentBrowserStatus>
  /** @param target - validated HTTP(S) address; loading failures are published in state. */
  loadUrl(target: BrowserTarget): void
  /** Move backward when the provider reports an available entry. */
  goBack(): void
  /** Move forward when the provider reports an available entry. */
  goForward(): void
  /** Reload the current address without creating a new history entry. */
  reload(): void
  /** @returns after the page, listeners and pending initialization have been released; repeated calls join disposal. */
  dispose(): Promise<void>
}

/**
 * Create idle navigation state without a page target.
 * @returns state before any page has been requested.
 */
export function emptyBrowserFrame(): BrowserFrameState {
  return { target: undefined, address: 'empty', loading: false, canGoBack: false, canGoForward: false,
    error: undefined, sandboxEnabled: undefined, agentState: 'unbound' }
}
