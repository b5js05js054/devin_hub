import { describe, expect, it } from 'vitest'
import { OutputLedger } from '../src/output-ledger.ts'

describe('ordered output prefix', () => {
  it('retains a multibyte prefix without killing successful work or admitting later chunks', () => {
    const ledger = new OutputLedger(16)
    const logs: string[] = []
    ledger.admit('first', logs)
    ledger.admit('界界界界界', logs)
    ledger.admit('last', logs)
    const result = ledger.success(logs)
    expect(result).toEqual({ logs: ['first', '界'], outputTruncated: true })
    expect(Buffer.byteLength(JSON.stringify(result.logs))).toBeLessThanOrEqual(16)
  })

  it('preserves the actual failure kind when diagnostic text must be truncated', () => {
    const ledger = new OutputLedger(12)
    const result = ledger.failure([], { kind: 'exception', message: 'long diagnostic detail' })
    expect(result.error?.kind).toBe('exception')
    expect(result.outputTruncated).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(result.logs)) + Buffer.byteLength(JSON.stringify(result.error?.message))).toBeLessThanOrEqual(12)
  })
})
