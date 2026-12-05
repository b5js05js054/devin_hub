/** Deployment limits for IDE Git operations and language queries. */
import z from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

/** Resource bounds resolved by the owning function plugin before service registration. */
export interface HostConfig {
  /** Git executable in the shared filesystem/subprocess execution world. */
  readonly gitExecutable: string
  /** Git status and diff deadline, including lookup, policy and filesystem validation. */
  readonly gitTimeoutMs: number
  /** Managed subprocess termination grace. */
  readonly gitGraceMs: number
  /** Inclusive cap per captured Git output stream, without a spill file. */
  readonly gitMaxOutputBytes: number
  /** Largest number of status entries returned. */
  readonly gitMaxEntries: number
  /** Inclusive UTF-8 JSON byte cap on a complete status or diff result. */
  readonly gitMaxResultBytes: number
  /** Whole review/confirmation deadline, including all confined Git invocations. */
  readonly gitReviewTimeoutMs: number
  /** Maximum administrative entries inspected when checking repository containment. */
  readonly gitReviewMaxMetadataEntries: number
  /** Confirmation lifetime measured from the completed preview. */
  readonly gitReviewTtlMs: number
  /** Local branch names protected from commits and branch operations. */
  readonly gitProtectedBranches: string[]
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
  gitReviewTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(90_000),
  gitReviewMaxMetadataEntries: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(20_000),
  gitReviewTtlMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(300_000),
  gitProtectedBranches: z.array(z.string()).default(['main', 'master', 'production', 'release']),
  languageTimeoutMs: z.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(30_000),
  languageMaxResults: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(200),
  languageMaxResultBytes: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(256 * 1024),
})
