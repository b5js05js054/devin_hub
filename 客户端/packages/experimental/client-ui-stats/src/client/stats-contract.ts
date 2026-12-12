/** Loaded-window statistics derived exclusively from existing Session events. */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** One paired top-level tool call; parallel spans are kept distinct. */
export interface StatsCall {
  readonly id: string
  readonly name: string
  readonly start: number | null
  readonly end: number | null
}

/** Per-step event accumulator owned by its Conversation Context. */
export interface StatsStepState {
  readonly turn: number
  readonly step: number
  readonly start: number | null
  readonly end: number | null
  readonly first: number | null
  readonly message: number | null
  readonly usage: TokenUsage | null
  readonly interrupted: boolean
  readonly calls: Map<string, StatsCall>
}

/** Numeric metrics; null means absent evidence, never an estimated zero. Durations are milliseconds. */
export interface StatsMetrics {
  readonly context: number | null
  readonly output: number | null
  readonly cacheRead: number | null
  readonly cacheWrite: number | null
  readonly cacheHit: number | null
  readonly ttft: number | null
  readonly model: number | null
  readonly decode: number | null
  readonly tool: number | null
  readonly toolWall: number | null
  readonly tps: number | null
  readonly wall: number | null
}

/** One step row with its stable turn/step identity and evidence status. */
export interface StatsStepMetrics extends StatsMetrics {
  readonly turn: number
  readonly step: number
  readonly start: number | null
  readonly end: number | null
  readonly running: boolean
  readonly interrupted: boolean
  readonly toolPending: number
}

/** One expandable turn, with cache share weighted by reported prompt tokens. */
export interface StatsTurnMetrics extends StatsMetrics {
  readonly turn: number
  readonly steps: readonly StatsStepMetrics[]
  readonly running: boolean
}

/** Conversation target snapshot over the currently loaded Session window. */
export interface StatsSnapshot {
  readonly turns: readonly StatsTurnMetrics[]
  readonly stepCount: number
}

/** Definition output, one node per turn/step pair. */
export interface StatsViewNode extends ConversationViewNode {
  readonly data: StatsStepMetrics
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationViewSnapshotMap {
    /** Statistics over loaded events, separate from Host whole-session totals. */
    stats: StatsSnapshot
  }
}
