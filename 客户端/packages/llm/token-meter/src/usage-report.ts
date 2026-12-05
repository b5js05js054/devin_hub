/** Read-only cross-session usage from locally owned Turn histories. */
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { deriveTurnAttempts } from './turn-usage.ts'

/** Dimensions available for a workspace usage report. Dates use UTC. */
export type UsageDimension = 'project' | 'model' | 'expert' | 'day'

/** Versioned USD rates per million tokens for a provider and model, effective in Unix milliseconds. */
export interface UsageRate {
  /** Provider identifier recorded on the request. */
  provider: string
  /** Model identifier recorded on the request. */
  model: string
  /** Price schedule identifier shown in the report. */
  version: string
  /** First applicable response timestamp in Unix milliseconds. */
  effectiveFrom: number
  /** USD per million uncached input tokens. */
  input: number
  /** USD per million output tokens. */
  output: number
  /** USD per million cache-read tokens. */
  cacheRead: number
  /** USD per million cache-write tokens. */
  cacheWrite: number
}

/** Subtotals and disclosure coverage for one group. Null means no measurement was available. */
export interface UsageReportRow {
  label: string | null
  knownTokens: number | null
  reportedTurns: number
  unknownTurns: number
  estimatedUsd: number | null
  unpricedTurns: number
  priceVersions: string[]
  estimatesByVersion: { provider: string; model: string; version: string; effectiveFrom: number; estimatedUsd: number }[]
}

interface Source {
  events: readonly SessionEvent[]
  inheritedEventCount: number
  project: string
  expert: string | null
}

/** Aggregates one authorized observation at a time without retaining message content. */
export class UsageLedger {
  private readonly groups = new Map<string | null, UsageReportRow>()

  constructor(private readonly dimension: UsageDimension, private readonly rates: readonly UsageRate[]) {}

  /** Fold one session after its inherited prefix.
   * @param source - history and attribution from one authorized session.
   */
  add(source: Source): void {
    let start: number | undefined
    for (let i = source.inheritedEventCount; i < source.events.length; i++) {
      const type = source.events[i]?.type
      if (type === 'turn/start') {
        if (start !== undefined) this.turn(source, start, i)
        start = i
      } else if (type === 'turn/end' && start !== undefined) {
        this.turn(source, start, i + 1)
        start = undefined
      }
    }
    if (start !== undefined) this.turn(source, start, source.events.length)
  }

  private turn(source: Source, start: number, end: number): void {
    const events = source.events.slice(start, end)
    const attempts = deriveTurnAttempts(events)
    const seen = new Set<UsageReportRow>()
    const unpriced = new Set<UsageReportRow>()
    for (const attempt of attempts ?? [undefined]) {
      const route = attempt?.route
      const time = attempt?.reportedAt ?? events[0]!.time
      const label = this.dimension === 'project' ? source.project : this.dimension === 'expert' ? source.expert
        : this.dimension === 'day' ? new Date(time).toISOString().slice(0, 10) : route ? `${route.provider}/${route.model}` : null
      let row = this.groups.get(label)
      if (!row) {
        row = { label, knownTokens: null, reportedTurns: 0, unknownTurns: 0, estimatedUsd: null, unpricedTurns: 0, priceVersions: [], estimatesByVersion: [] }
        this.groups.set(label, row)
      }
      if (!attempt) {
        row.unknownTurns++
        unpriced.add(row)
        continue
      }
      seen.add(row)
      const total = (row.knownTokens ?? 0) + attempt.totalTokens
      if (!Number.isSafeInteger(total)) throw new RangeError('usage total exceeds the safe integer range')
      row.knownTokens = total
      const rate = route && this.rates.find(item => item.provider === route.provider && item.model === route.model && item.effectiveFrom <= time)
      // An omitted cache bucket can be zero only if the authoritative total proves it.
      const remaining = attempt.totalTokens - attempt.outputTokens - attempt.inputTokens
      const read = attempt.cacheReadTokens ?? (remaining === (attempt.cacheWriteTokens ?? 0) ? 0 : undefined)
      const write = attempt.cacheWriteTokens ?? (remaining === (attempt.cacheReadTokens ?? 0) ? 0 : undefined)
      if (!rate || read === undefined || write === undefined) { unpriced.add(row); continue }
      const cost = (attempt.inputTokens * rate.input + attempt.outputTokens * rate.output + read * rate.cacheRead + write * rate.cacheWrite) / 1_000_000
      const estimate = (row.estimatedUsd ?? 0) + cost
      if (!Number.isFinite(estimate)) throw new RangeError('usage estimate exceeds the numeric range')
      row.estimatedUsd = estimate
      const historical = row.estimatesByVersion.find(item => item.provider === rate.provider && item.model === rate.model && item.effectiveFrom === rate.effectiveFrom)
      if (historical) historical.estimatedUsd += cost
      else row.estimatesByVersion.push({ provider: rate.provider, model: rate.model, version: rate.version, effectiveFrom: rate.effectiveFrom, estimatedUsd: cost })
      if (!row.priceVersions.includes(rate.version)) row.priceVersions.push(rate.version)
    }
    for (const row of seen) row.reportedTurns++
    for (const row of unpriced) row.unpricedTurns++
  }

  /** @returns groups sorted by measured tokens, then their displayed label. */
  rows(): UsageReportRow[] {
    return [...this.groups.values()].sort((a, b) => (b.knownTokens ?? -1) - (a.knownTokens ?? -1) || (a.label ?? '').localeCompare(b.label ?? ''))
  }
}
