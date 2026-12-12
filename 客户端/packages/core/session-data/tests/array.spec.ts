/** Array data owns immutable history independently of live Session and Agent lifecycles. */
import { expect, it } from 'vitest'
import { Session, SessionId, SessionLogOffset, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'

it('keeps one read-only view, evaluates only new events, and preserves reads after close', async () => {
  const api = await import('../src/index.ts')
  expect(api).toHaveProperty('ArraySessionData')
  if (!('ArraySessionData' in api)) throw new Error('ArraySessionData is unavailable')
  const data = new api.ArraySessionData({
    header: { version: SESSION_FORMAT_VERSION, id: SessionId('array-data'), createdAt: 1, isSeeded: false },
    events: [], inheritedEventCount: SessionLogOffset(0),
  })
  const view = data.readonlyView()
  expect(view).toBe(data.readonlyView())
  expect(view).not.toHaveProperty('append')
  const session = Session.fromData(data, { mode: 'create' })
  let evaluated = 0
  const count = { key: 'turns', init: () => 0, apply: (state: number, event: { type: string }) => {
    evaluated++
    return event.type === 'turn/start' ? state + 1 : state
  } }
  expect(view.evaluateState(count)).toBe(0)
  session.append('turn/start', { turn: 1 })
  expect(view.evaluateState(count)).toBe(1)
  expect(view.evaluateState(count)).toBe(1)
  expect(evaluated).toBe(1)
  const before = await view.readEvents()
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  expect(before).toHaveLength(1)
  expect(await view.readEvents(SessionLogOffset(1))).toMatchObject([{ type: 'turn/end', seq: 1 }])
  await data.close()
  expect(await view.readEvents()).toHaveLength(2)
  expect(() => data.append([{ type: 'turn/start', seq: SessionSeq(2), time: 2, data: { turn: 2 } }])).toThrow(/closed/)
})
