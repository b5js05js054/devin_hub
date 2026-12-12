/** Data validation does not construct or publish a live Session. */
import { expect, it } from 'vitest'
import * as SessionApi from '@deepseek-ai/dsh-session'
import { SessionId, SessionLogOffset, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionHeader } from '@deepseek-ai/dsh-session'

it('validates a data snapshot without adding a resume marker and rejects a noncontiguous log', () => {
  expect(SessionApi).toHaveProperty('checkSessionLog')
  const header: SessionHeader = { version: SESSION_FORMAT_VERSION, id: SessionId('validated-data'), createdAt: 1, isSeeded: false }
  const seed = [{ type: 'turn/start' as const, seq: SessionSeq(0), time: 1, data: { turn: 1 } }]
  const log = SessionApi.checkSessionLog(header.id, header, seed, SessionLogOffset(0))
  expect(log.header).toEqual(header)
  expect(log.events).toEqual(seed)
  expect(log.events).toHaveLength(1)
  expect(log.events[0]).not.toBe(seed[0])
  expect(Object.isFrozen(log.events[0]?.data)).toBe(true)
  expect(() => SessionApi.checkSessionLog(header.id, header, [{ ...seed[0]!, seq: SessionSeq(2) }], SessionLogOffset(0)))
    .toThrow(/contiguous/)
})
