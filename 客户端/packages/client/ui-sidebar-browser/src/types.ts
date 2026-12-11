/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { AgentBrowserOutcome, AgentBrowserStatus, LocalDebugReply, LocalDebugRequest } from '@deepseek-ai/dsh-browser-use'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** Renderer-issued identity of one cancellable Agent command batch. */
export type DesktopBrowserRequestId = Branded<'DesktopBrowserRequestId'>

/** A guest's approved, process-local storage partition. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly partition: string
}

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** @param workspace - resolved storage account. @returns one approved guest reservation. */
  acquire(workspace: string): Promise<DesktopBrowserReservation>
  /** @param lease - the caller's reservation. @returns after its guest has been destroyed. */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /** @param lease - window-owned guest. @param request - explicit local development gesture. @returns scoped evidence or refusal. */
  debug?(lease: DesktopBrowserLeaseId, request: LocalDebugRequest): Promise<LocalDebugReply>
  /** @param lease - selected guest. @param sessionId - Session granted after a user gesture. @returns the exact active grant. */
  authorize?(lease: DesktopBrowserLeaseId, sessionId: SessionId): Promise<AgentBrowserStatus>
  /** Stop Agent control and await in-flight command quiescence. @param lease - selected guest. @returns the stopped binding. */
  stop?(lease: DesktopBrowserLeaseId): Promise<AgentBrowserStatus>
  /** Execute in the authorized guest; only never-authorized Sessions are unbound. @param sessionId - originating Session. @param requestId - unique command batch identity. @param commands - serializable browser commands. @returns the settled batch outcome. */
  runAgent?(sessionId: SessionId, requestId: DesktopBrowserRequestId, commands: readonly (readonly string[])[]): Promise<AgentBrowserOutcome>
  /** Cancel one batch without revoking the user grant. @param requestId - batch owned by this window. @returns after the batch reaches quiescence. */
  cancelAgent?(requestId: DesktopBrowserRequestId): Promise<void>
  /**
   * Read any surviving active or stopped binding before showing Session-scoped controls.
   * @param lease - selected window-owned guest.
   * @returns its surviving binding, or undefined before authorization.
   */
  agentStatus?(lease: DesktopBrowserLeaseId): Promise<AgentBrowserStatus | undefined>
  /**
   * Subscribe to grant transitions for this lease.
   * @param lease - selected window-owned guest.
   * @param listener - receives transitions for this exact lease.
   * @returns the subscription disposer.
   */
  onAgentStatus?(lease: DesktopBrowserLeaseId, listener: (status: AgentBrowserStatus) => void): () => void
  /** @param lease - originating guest. @param listener - approved URL consumer. @returns unsubscribe callback. */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
}
