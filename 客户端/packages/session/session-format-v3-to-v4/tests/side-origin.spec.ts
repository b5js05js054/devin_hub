/** Current V4 side-chat headers round-trip without weakening historical generation admission. */
import { expect, it } from 'vitest'
import { releasedV4SessionFormatCodec } from '../src/codec.ts'
import { releasedV2SessionFormatCodec } from '@deepseek-ai/dsh-session-format-v2-to-v3'
import { SessionLogScanner } from '@deepseek-ai/dsh-session-persistence-jsonl/src/format.ts'

it('preserves side origin in current physical headers and scanners but keeps historical origins closed', () => {
  const logical = { version: 4, id: 'side-format', createdAt: 1, delegationDepth: 0, isSeeded: false, origin: 'side' as const }
  const physical = { type: 'session', version: 4, id: 'side-format', createdAt: 1, delegationDepth: 0, isSeeded: false, origin: 'side' }
  expect(releasedV4SessionFormatCodec.encodeHeader(logical, 0)).toEqual(physical)
  expect(releasedV4SessionFormatCodec.decodeHeader(physical)).toEqual(logical)
  expect(releasedV4SessionFormatCodec.createDecoder(physical, 'strict').header).toEqual(logical)
  const scanner = new SessionLogScanner(Buffer.from(JSON.stringify(physical) + '\n'))
  expect(scanner.finish().meta).toMatchObject({ origin: 'side', id: 'side-format', version: 4 })
  expect(() => releasedV2SessionFormatCodec.decodeHeader({ ...physical, version: 2 })).toThrow(/origin/)
  expect(() => releasedV4SessionFormatCodec.decodeHeader({ ...physical, origin: 'other' })).toThrow(/origin/)
})
