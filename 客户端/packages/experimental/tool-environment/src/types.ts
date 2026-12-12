/** Durable host selections and their projection state. */
import type { EnvironmentId } from '@deepseek-ai/dsh-experimental-environment/types'
import type {} from '@deepseek-ai/dsh-session-projection/types'

/** One committed execution host and its canonical absolute directory. */
export interface ToolEnvironmentSelection { readonly host: EnvironmentId; readonly cwd: string }

/** Invalid durable data cannot authorize a local fallback. */
export interface ToolEnvironmentState { readonly selection: ToolEnvironmentSelection | null; readonly invalid: boolean }

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Committed execution host and directory, or an explicit invalid-record state. */
    toolEnvironment: ToolEnvironmentState
  }
  interface SessionProjectionStateMap {
    /** Replay-safe execution host selection; no provider instances are persisted. */
    toolEnvironment: ToolEnvironmentState
  }
}
