/** Deployment limits for read-only IDE subprocess and saved-file queries. */
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

/** Resource bounds resolved by the owning function plugin before service registration. */
export interface HostConfig {
  /** Git executable in the shared filesystem/subprocess execution world. */
  readonly gitExecutable: string
  /** Whole Git call deadline, including lookup, policy and filesystem validation. */
  readonly gitTimeoutMs: number
  /** Managed subprocess termination grace. */
  readonly gitGraceMs: number
  /** Inclusive cap per captured Git output stream, without a spill file. */
  readonly gitMaxOutputBytes: number
  /** Largest number of status entries returned. */
  readonly gitMaxEntries: number
  /** Inclusive UTF-8 JSON byte cap on a complete status or diff result. */
  readonly gitMaxResultBytes: number
  /** Whole saved-file language query deadline. */
  readonly languageTimeoutMs: number
  /** Largest number of language locations or diagnostics returned. */
  readonly languageMaxResults: number
  /** Inclusive UTF-8 JSON byte cap on a complete language result. */
  readonly languageMaxResultBytes: number
}

/** Loader validation and explicit defaults for IDE Host resource bounds. */
export const HostConfig: z<HostConfig> = z.object({
  gitExecutable: z.string().default('git'),
  gitTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(15_000),
  gitGraceMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(2_000),
  gitMaxOutputBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(2 * 1024 * 1024),
  gitMaxEntries: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(2_000),
  gitMaxResultBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(2 * 1024 * 1024),
  languageTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
  languageMaxResults: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(200),
  languageMaxResultBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(256 * 1024),
})
