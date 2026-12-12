/** Combined byte accounting for ordered captured text and terminal data. @module */
import type { PtcJsonValue, PtcRunFailure, PtcRunResult } from '@deepseek-ai/dsh-ptc-runtime'
import { jsonStringBytesUpTo, jsonValueBytesUpTo, truncateJsonStringBytes } from './output-json.ts'

/** One run's output ledger; captured text truncation never stops program execution. */
export class OutputLedger {
  private bytes = 2
  private entries = 0
  truncated = false

  constructor(private readonly maxBytes: number, private readonly overflowMessage?: string) {}

  /** @param text - Next emitted text. @param sink - Ordered retained prefix. @returns Whether the complete entry fitted. */
  admit(text: string, sink: string[]): boolean {
    if (this.truncated) return false
    const separator = this.entries > 0 ? 1 : 0
    const remaining = this.maxBytes - this.bytes - separator
    const size = jsonStringBytesUpTo(text, remaining)
    if (size === undefined) {
      this.truncated = true
      const prefix = truncateJsonStringBytes(text, remaining)
      if (prefix.length > 0) sink.push(prefix)
      return false
    }
    this.bytes += size + separator
    this.entries += 1
    sink.push(text)
    return true
  }

  /** @param logs - Retained output. @param value - Requested completion; absent preserves only logs. @returns Bounded success or an oversized-completion failure. */
  success(logs: string[], value?: PtcJsonValue): PtcRunResult {
    const size = value === undefined ? 0 : jsonValueBytesUpTo(value, this.maxBytes - 2)
    if (size === undefined) return this.limit(logs)
    return { ...this.retain(logs, size), ...value === undefined ? {} : { value } }
  }

  /** @param logs - Retained output. @param error - Actual terminal failure. @returns Its original kind with bounded text. */
  failure(logs: string[], error: PtcRunFailure): PtcRunResult {
    const message = truncateJsonStringBytes(error.message, this.maxBytes - 2)
    this.truncated ||= message !== error.message
    return { ...this.retain(logs, Buffer.byteLength(JSON.stringify(message))), error: { ...error, message } }
  }

  /** @param logs - Retained output. @returns Explicit failure for an oversized requested completion. */
  limit(logs: string[]): PtcRunResult {
    this.truncated = true
    return this.failure(logs, { kind: 'output-limit', message: this.overflowMessage ?? `completion value exceeded ${this.maxBytes} bytes` })
  }

  private retain(logs: string[], terminalBytes: number): Pick<PtcRunResult, 'logs' | 'outputTruncated'> {
    const retained: string[] = []
    const ledger = new OutputLedger(this.maxBytes - terminalBytes)
    for (const text of logs) if (!ledger.admit(text, retained)) break
    this.truncated ||= ledger.truncated
    return { logs: retained, ...this.truncated ? { outputTruncated: true } : {} }
  }
}
