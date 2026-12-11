/** Serializable same-page browser data and the Host dispatch event. */
import type { Agent } from '@deepseek-ai/dsh-agent/types'
import type { Scoped } from '@deepseek-ai/dsh-scope'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'

/** JSON request forwarded from the native browser tool to the active Desktop guest. */
export interface AgentBrowserRequest {
  readonly sessionId: SessionId
  readonly commands: readonly (readonly string[])[]
}

/** Status pushed by Desktop after an explicit user authorization or stop. */
export interface AgentBrowserStatus {
  readonly sessionId: SessionId
  readonly lease: Branded<'DesktopBrowserLeaseId'>
  readonly state: 'active' | 'stopped'
}

/** Batch output matches the browser tool's canonical result fields. */
export interface AgentBrowserOutput {
  readonly results: { command: string[]; success: boolean; error?: string; result?: JsonValue }[]
  readonly skipped: number
  readonly files: string[]
}

/** Claimed Guest execution, explicit stop, or absent session binding. */
export type AgentBrowserOutcome =
  | { readonly kind: 'handled'; readonly output: AgentBrowserOutput }
  | { readonly kind: 'unbound' }

/** Host-only request identity and cancellation fields added before dispatch. */
export interface AgentBrowserDispatchRequest extends AgentBrowserRequest {
  readonly agent: Agent
  readonly signal: AbortSignal
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Ask the Session's Client to drive its explicitly authorized Desktop guest.
     * @mode waterfall
     * @param request - selected Session commands and local cancellation.
     * @param next - delegate when no Client claims this Session.
     * @returns a handled batch or an unbound Session outcome.
     */
    'browser/request'(this: Scoped<Agent>, request: AgentBrowserDispatchRequest, next: () => Promise<AgentBrowserOutcome>): Promise<AgentBrowserOutcome>
  }
}