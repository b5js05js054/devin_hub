/**
 * Types for the TypeScript SDK client: launch options, notification shapes,
 * and owned activity results.
 *
 * @module @deepseek-ai/dsh-sdk-client/types
 */

import type { ContentBlock, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { SdkPromptContentBlock, SdkUserQuestionRequest, SdkUserQuestionResult } from '@deepseek-ai/dsh-sdk-protocol'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** One server-to-client notification as received off the wire. */
export interface HarnessNotification {
  /** The JSON-RPC notification method name. */
  method: string
  /** The raw params object; see `HarnessSdkNotificationMap` for the shapes per method. */
  params: Record<string, unknown>
}

/** Predicate deciding whether a subscription receives a notification. */
export type NotificationFilter = (notification: HarnessNotification) => boolean

/** Launch and timeout options for {@link HarnessClient}. */
export interface HarnessClientOptions {
  /** Answer or dismiss native runtime questions; release host work when the supplied signal aborts. */
  onUserQuestion?: (request: SdkUserQuestionRequest, context: { signal: AbortSignal }) => Promise<SdkUserQuestionResult>
  /** Observe decoded runtime stderr chunks as they arrive; failures are reported on parent stderr. */
  onStderr?: (text: string) => void
  /** Absolute or caller-relative dsh CLI module; omitted resolves this package's same-version dependency. */
  dshBin?: string
  /** Named profile serving the SDK protocol (default `sdk`). */
  profile?: string
  /** Ordered per-launch profile patches; relative paths resolve before spawn. */
  patches?: string[]
  /** Explicit Harness home for this child; relative paths resolve before spawn. */
  dshHome?: string
  /** Working directory for the dsh process itself. */
  processCwd?: string
  /**
   * The complete child environment, read when {@link HarnessClient.start}
   * spawns. `undefined` reads the parent env at that time; passing an object
   * reads that object at spawn and replaces the parent environment entirely, so callers own
   * credential policy (see `scrubbedParentEnv` in `@deepseek-ai/dsh-subprocess`
   * for the shared scrub-then-merge base).
   */
  env?: NodeJS.ProcessEnv
  /** Bound (ms) on the initial profile handshake (default 10000). */
  initializeTimeoutMs?: number
  /** Per-request timeout (ms); `undefined` waits indefinitely (a turn can legitimately run long). */
  requestTimeoutMs?: number
  /** Bound (ms) on the protocol `shutdown` exchange inside `close()` (default 1000). */
  shutdownTimeoutMs?: number
  /** Grace (ms) for the runtime's stdin-EOF quiesce during `close()` (default 6000). */
  disposeEofGraceMs?: number
  /** Termination confirmation window (ms) after SIGTERM/SIGKILL during `close()` (default 3000). */
  disposeGraceMs?: number
}

/** Options for the high-level {@link DeepSeekHarness} wrapper. */
export interface DeepSeekHarnessOptions extends HarnessClientOptions {
  /** Workspace cwd recorded on every SDK-created session (default: the process cwd, else `process.cwd()`). */
  cwd?: string
  /** Provider route for SDK-created agents (default `deepseek-official`). */
  provider?: string
  /** Model for SDK-created agents (default `deepseek-v4-flash`). */
  model?: string
  /** Adapter-owned reasoning effort for the selected provider/model route. */
  reasoningEffort?: ReasoningEffortId
  /** Maximum output tokens for each conversation-model request. */
  maxTokens?: number
}

/** Prompt receipt-to-idle activity or a native command through its correlated completion. */
export interface RunResult {
  /** The session the activity ran on. */
  sessionId: string
  /** Last root assistant text, or the native command result for state-only commands; empty when neither exists. */
  finalResponse: string
  /** Last root turn outcome, or the native command outcome; absent only on caller-constructed legacy results. */
  finishReason?: string | null
  /** Every `session.event` payload for the root session, in wire order. */
  events: SessionEvent[]
  /** Every notification for the root session and discovered descendants, in wire order. */
  notifications: HarnessNotification[]
}

/** Re-exported content-block alias so SDK callers need no extra import. */
export type { ContentBlock }
export type { SdkPromptContentBlock }
