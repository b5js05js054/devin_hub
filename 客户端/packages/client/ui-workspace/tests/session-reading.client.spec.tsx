// @vitest-environment jsdom
/** The reading action and acknowledgement against the assembled Client. */
import { fireEvent, within } from '@testing-library/react'
import { createClientTest, webApp } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionControlFrame, SessionFollowFrame, SessionReadingState } from '@deepseek-ai/dsh-api-session-controller/types'
import { ok, type RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import { beforeEach, expect, onTestFinished, vi } from 'vitest'

const roster = webApp.closure(['@deepseek-ai/dsh-client-ui-workspace', '@deepseek-ai/dsh-client-ui-session'])
const it = createClientTest({ roster })
const browserIt = createClientTest({ roster }, { mount: true })
const ID = SessionId('reading-target')
const CONTROL = 'session/control'
const MARK = 'session/markReading'
const FOLLOW = 'session/follow'
const COLD_BOOT_TIMEOUT_MS = 60_000
const revision = 'fixture-reading-1' as SessionReadingState['revision']
const completed = { sessionId: ID, completedSeq: SessionSeq(1), readSeq: null, manualUnread: false, revision } satisfies SessionReadingState
const manual = { ...completed, manualUnread: true, readSeq: SessionSeq(1) } satisfies SessionReadingState
const startTurn: SessionEvent<'turn/start'> = { type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } }
const endTurn = {
  type: 'turn/end', seq: SessionSeq(1), time: 2, data: { turn: 1, reason: { kind: 'completed' } },
} satisfies SessionEvent<'turn/end'>

usePinnedBrowserLanguages('en-US')
beforeEach(() => { localStorage.clear() })

function baseline(reading?: readonly SessionReadingState[]) {
  return { type: 'baseline', value: { projections: {}, ...(reading === undefined ? {} : { reading }) } } satisfies SessionControlFrame
}

function update(reading: SessionReadingState) {
  return { type: 'projection', sessionId: reading.sessionId, key: 'session-controller/reading', value: null, seq: 0, reading } satisfies SessionControlFrame
}

function setup(mock: RemoteMock, reading?: readonly SessionReadingState[]) {
  mock.remote.session.list.mockResolvedValue(ok({ items: [{
    sessionId: ID, updatedAt: 10, running: false, blank: false, agentAvailable: true,
    projections: { kind: 'sequenced', asOfSeq: 0, values: { title: 'Reading target' } },
  }] }))
  mock.stream(CONTROL, (_args, stream) => { stream.push(baseline(reading)) })
  mock.unary(MARK, ok(undefined))
}

it('sets the badge from Host frames, drops stale state at reconnect, and keeps no badge after an empty baseline', async ({ mock, start }) => {
  setup(mock, [])
  const client = await start()
  const statuses = client.ctx.uiSession.sessionStatus
  const unread = () => statuses.getSnapshot().get(ID)?.completionUnread
  await vi.waitFor(() => { expect(unread()).toBe(false) })
  mock.streams.push(CONTROL, update(manual))
  await vi.waitFor(() => { expect(unread()).toBe(true) })

  mock.stream(CONTROL, () => {})
  client.connection.reconnect()
  await vi.waitFor(() => { expect(mock.log.streams(CONTROL)).toHaveLength(2) })
  await vi.waitFor(() => { expect(unread()).toBe(false) })
  mock.streams.push(CONTROL, baseline([manual]))
  await vi.waitFor(() => { expect(unread()).toBe(true) })

  mock.stream(CONTROL, (_args, stream) => { stream.push(baseline([])) })
  client.connection.reconnect()
  await vi.waitFor(() => { expect(mock.log.streams(CONTROL)).toHaveLength(3) })
  await vi.waitFor(() => { expect(unread()).toBe(false) })
}, COLD_BOOT_TIMEOUT_MS)

browserIt('sends the owner menu mark once and waits for the stream before relabelling', async ({ mock, start }) => {
  setup(mock, [])
  const client = await start()
  const following = within(document.body)
  fireEvent.click(await following.findByText('Ungrouped'))
  const trigger = await following.findByRole('button', { name: 'Session actions for Reading target' })
  fireEvent.click(trigger)
  fireEvent.click(await following.findByRole('menuitem', { name: 'Mark as unread' }))
  await vi.waitFor(() => { expect(mock.log.requests(MARK)).toHaveLength(1) })
  expect(client.ctx.uiSession.sessionStatus.getSnapshot().get(ID)?.completionUnread).toBe(false)
  mock.streams.push(CONTROL, update({ ...manual, completedSeq: null, readSeq: null }))
  await vi.waitFor(() => { expect(client.ctx.uiSession.sessionStatus.getSnapshot().get(ID)?.completionUnread).toBe(true) })
  fireEvent.click(trigger)
  expect(await following.findByRole('menuitem', { name: 'Mark as read' })).toBeTruthy()
}, COLD_BOOT_TIMEOUT_MS)

browserIt('offers no mark action before an owner reading baseline is available', async ({ mock, start }) => {
  setup(mock)
  await start()
  const following = within(document.body)
  fireEvent.click(await following.findByText('Ungrouped'))
  fireEvent.click(await following.findByRole('button', { name: 'Session actions for Reading target' }))
  expect(await following.findByRole('menuitem', { name: 'Rename' })).toBeTruthy()
  expect(following.queryByRole('menuitem', { name: 'Mark as unread' })).toBeNull()
  expect(mock.log.requests(MARK)).toHaveLength(0)
})

it('acknowledges the exact loaded completion only in a visible, focused main Conversation', async ({ mock, start }) => {
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  onTestFinished(() => { focus.mockRestore(); visibility.mockRestore() })
  setup(mock, [completed])
  let endPublished = false
  mock.stream(FOLLOW, (_args, stream) => {
    const events = endPublished ? [startTurn, endTurn] : [startTurn]
    const cursor = endPublished ? 1 : 0
    stream.push({
      type: 'snapshot', header: { version: SESSION_FORMAT_VERSION, id: ID, createdAt: 1, isSeeded: false },
      records: events.map(event => ({ type: 'event', event })), cursor, hasMore: false,
      projections: { asOfSeq: cursor, values: {} }, assistantStream: { revision: 0 },
    } satisfies SessionFollowFrame)
  })
  const client = await start()
  const sessions = client.ctx.sessions
  await sessions.refresh()
  using main = sessions.retain(ID, { source: 'mainView' })
  await main.ready
  await vi.waitFor(() => { expect(client.ctx.uiSession.sessionStatus.getSnapshot().get(ID)?.completionUnread).toBe(true) })

  focus.mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  await new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve() }) })
  expect(mock.log.requests(MARK)).toHaveLength(0)

  visibility.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  endPublished = true
  mock.streams.push(FOLLOW, { type: 'event', event: endTurn } satisfies SessionFollowFrame)
  await mock.streams.drained(FOLLOW)
  await new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve() }) })
  expect(mock.log.requests(MARK)).toHaveLength(0)

  main.release()
  await client.flush()
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve() }) }) })
  expect(mock.log.requests(MARK)).toHaveLength(0)

  using reopened = sessions.retain(ID, { source: 'mainView' })
  await reopened.ready
  await vi.waitFor(() => { expect(mock.log.requests(MARK)).toHaveLength(1) })
  expect(mock.log.requests(MARK)[0]).toEqual({
    sessionId: ID, action: { kind: 'acknowledge', completedSeq: 1 },
  })
})
