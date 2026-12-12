/** Provider-neutral code-host requests and bounded read results. */
import type { Agent } from '@deepseek-ai/dsh-agent'

/** Parsed HTTPS change-request reference; repository stays host-owned, not a local path. */
export interface ForgeRef { readonly forge: string; readonly host: string; readonly repository: string; readonly number: number; readonly url: string }
/** One check at the read head revision. */
export interface ForgeCheck { readonly name: string; readonly state: 'pending' | 'success' | 'failure' | 'skipped'; readonly url: string | null }
/** A conversation note or review discussion; body is untrusted Markdown source. */
export interface ForgeDiscussion { readonly id: string; readonly body: string; readonly author: string | null; readonly url: string | null; readonly resolved: boolean | null }
/** Read-only change request, checks, diff and discussions from one verified head. */
export interface ForgeSnapshot {
  readonly ref: ForgeRef
  readonly title: string
  readonly state: string
  readonly draft: boolean
  readonly head: string
  readonly base: string
  readonly checks: readonly ForgeCheck[]
  readonly diff: string
  readonly discussions: readonly ForgeDiscussion[]
}
/** Explicit human review action; retries are never automatic. */
export type ForgeWrite = { readonly expectedHead: string } & (
  | { readonly kind: 'comment'; readonly body: string }
  | { readonly kind: 'reply'; readonly discussion: string; readonly body: string }
  | { readonly kind: 'resolve'; readonly discussion: string; readonly resolved: boolean }
  | { readonly kind: 'review'; readonly verdict: 'comment' | 'approve' | 'request-changes'; readonly body: string }
)
/** Resolved bounded subprocess outcome; command arguments never pass through a shell. */
export interface ForgeCommandResult { readonly stdout: string; readonly stderr: string; readonly exitCode: number }
/** Provider-scoped CLI invocation supplied by the registry, with the calling Agent's policy. */
export type ForgeRunner = (argv: readonly [string, ...string[]], options?: { readonly env?: Readonly<Record<string, string>>; readonly input?: string }) => Promise<ForgeCommandResult>
/** One family registered by a reversible plugin effect. */
export interface ForgeProvider {
  readonly id: string
  readonly label: string
  readonly hosts: readonly string[]
  /** @param url - user-supplied address. @returns canonical reference, or undefined for another provider. */
  parse(url: string): ForgeRef | undefined
  /** @param ref - parsed reference. @param run - policy-enforced CLI. @param signal - cancellation. @returns verified bounded change request. */
  read(ref: ForgeRef, run: ForgeRunner, signal: AbortSignal): Promise<ForgeSnapshot>
  /** @param ref - parsed reference. @param action - explicit review write. @param run - policy-enforced CLI. @param signal - cancellation. @returns after external acceptance. */
  write(ref: ForgeRef, action: ForgeWrite, run: ForgeRunner, signal: AbortSignal): Promise<void>
}
/** Local repository view; no checkout or mutation is performed. */
export interface ForgeLocal { readonly root: string; readonly branch: string; readonly status: string; readonly diff: string }
/** Explicit provider invocation owner. */
export interface ForgeCall { readonly agent: Agent; readonly signal: AbortSignal }
