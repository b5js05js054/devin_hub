// @vitest-environment jsdom
/** F58 follows real Session transport and the shipping assembler through the Client Loader. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load } from 'js-yaml'
import { expect, onTestFinished, vi } from 'vitest'
import type { Session } from '@deepseek-ai/dsh-api-session-controller/src/client/sessions/session.ts'
import type { SessionPage } from '@deepseek-ai/dsh-api-session-controller/types'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import type { RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { ConversationBinding } from '../src/client/conversation/assembly.ts'
import '@deepseek-ai/dsh-api-gateway/client'
import '@deepseek-ai/dsh-api-session-controller/client'
import '@deepseek-ai/dsh-api-workspace-controller/client'
import '@deepseek-ai/dsh-client-file-upload/client'
import '@deepseek-ai/dsh-client-locale/client'
import '@deepseek-ai/dsh-client-resources/client'
import '@deepseek-ai/dsh-client-shortcuts/client'
import '@deepseek-ai/dsh-client-ui-chat/client'
import '@deepseek-ai/dsh-client-ui-conversation/client'
import '@deepseek-ai/dsh-client-ui-input-trigger/client'
import '@deepseek-ai/dsh-client-ui-layout/client'
import '@deepseek-ai/dsh-client-ui-renderer/client'
import '@deepseek-ai/dsh-client-ui-session/client'
import '@deepseek-ai/dsh-client-ui-settings/client'
import '@deepseek-ai/dsh-client-ui-theme/client'
import '@deepseek-ai/dsh-client-ui-trajectory/client'
import '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import '@deepseek-ai/dsh-client-ui-workspace/client'
import '@deepseek-ai/dsh-typert-registry/client'

const SID = SessionId('f58-loader')
const yaml: unknown = load(readFileSync(resolve(import.meta.dirname, 'fixtures/retention-loader/cordis.yml'), 'utf8'))
if (!Array.isArray(yaml)) throw new Error('F58 fixture must contain Loader rows')
const rows = yaml.map((row: unknown) => {
  if (typeof row !== 'object' || row === null || !('name' in row) || typeof row.name !== 'string') {
    throw new Error('F58 fixture row must name its Client plugin')
  }
  return { name: row.name, inject: [], immediately: row.name === '@deepseek-ai/dsh-client-modules' }
})
const test = createClientTest({ roster: ClientRoster.of(rows) })

function turn(start: number, number: number) {
  return [
    { type: 'turn/start', seq: SessionSeq(start), time: start, data: { turn: number } },
    { type: 'step/start', seq: SessionSeq(start + 1), time: start + 1, data: { turn: number, step: 1 } },
    { type: 'user/message', seq: SessionSeq(start + 2), time: start + 2, surfaceOp: 'append',
      data: createUserMessage({ content: [{ type: 'text', text: `Prompt ${number}` }], source: { kind: 'user' } }) },
    { type: 'assistant/message', seq: SessionSeq(start + 3), time: start + 3, surfaceOp: 'append', data: {
      turn: number, step: 1, stream: [], message: { id: MessageId(`reply-${number}`), role: 'assistant',
        source: { kind: 'model', provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: `Answer ${number}` }] },
    } },
    { type: 'step/end', seq: SessionSeq(start + 4), time: start + 4, data: { turn: number, step: 1 } },
    { type: 'turn/end', seq: SessionSeq(start + 5), time: start + 5, data: { turn: number, reason: { kind: 'completed' } } },
  ] satisfies SessionEvent[]
}

function seed(mock: RemoteMock, events: SessionEvent[], hasMore = false): void {
  mock.load({ unary: {
    'session/list': { ok: true, value: { items: [
      { sessionId: SID, updatedAt: 1_000, running: false, blank: false, agentAvailable: true },
    ] } },
  }, stream: {
    'session/follow': (_args, stream) => { stream.push({ type: 'snapshot',
      header: { id: SID, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false },
      cursor: events.at(-1)?.seq ?? -1, records: events.map(event => ({ type: 'event', event })), hasMore,
      projections: { asOfSeq: events.at(-1)?.seq ?? -1, values: {} }, assistantStream: { revision: 0 },
    }) },
  } })
}

function turns(binding: ConversationBinding): readonly number[] {
  return binding.target('chat').getSnapshot()?.timeline.turnOrder ?? []
}

test('F58 drops assembled targets without the facet while the Session keeps following, then rebuilds once retained again', async ({ mock, start }) => {
  seed(mock, turn(0, 1))
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using work = client.ctx.sessions.retain(SID, { source: 'controllerOperation' })
  await work.ready
  const conversation = client.ctx.uiConversation.binding(work.binding)
  const target = conversation.target('chat')
  const unsubscribe = target.subscribe(() => {})
  try {
    expect(turns(conversation)).toEqual([])
    using first = client.ctx.sessions.retain(SID, { source: 'controllerOperation', facets: { conversation: true } })
    using second = client.ctx.sessions.retain(SID, { source: 'controllerOperation', facets: { conversation: true } })
    await Promise.all([first.ready, second.ready])
    expect(turns(conversation)).toEqual([1])
    expect(client.ctx.sessions.retainInfo(SID).getSnapshot().retainedFacets).toEqual({ conversation: 2 })
    first.release()
    expect(turns(conversation)).toEqual([1])
    second.release()
    expect(turns(conversation)).toEqual([])
    expect(conversation.openTurn.getSnapshot()).toBeUndefined()
    expect(client.ctx.sessions.binding(SID)).toBe(work.binding)
    mock.streams.push('session/follow', { type: 'event', event: {
      type: 'turn/start', seq: SessionSeq(6), time: 6, data: { turn: 2 },
    } })
    await mock.streams.drained('session/follow')
    expect(work.binding.eventSource.getSnapshot().entries.at(-1)?.event.seq).toBe(6)
    expect(turns(conversation)).toEqual([])
    using resumed = client.ctx.sessions.retain(SID, { source: 'controllerOperation', facets: { conversation: true } })
    await resumed.ready
    expect(conversation.target('chat')).toBe(target)
    expect(turns(conversation)).toEqual([1, 2])
    expect(conversation.openTurn.getSnapshot()).toBe(2)
    expect(mock.log.requests('session/follow')).toHaveLength(1)
  } finally { unsubscribe() }
}, 60_000)

test('F58 folds at the latest inherited divider for every target and restores the complete loaded history', async ({ mock, start }) => {
  const events: SessionEvent[] = [
    ...turn(0, 1),
    { type: 'session/end-seed', seq: SessionSeq(6), time: 6, data: { inherited: true } },
    ...turn(7, 2),
    { type: 'session/end-seed', seq: SessionSeq(13), time: 13, data: { inherited: true } },
    { type: 'session/end-seed', seq: SessionSeq(14), time: 14, data: {} },
    ...turn(15, 3),
  ]
  seed(mock, events)
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using reference = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await reference.ready
  const conversation = client.ctx.uiConversation.binding(reference.binding)
  conversation.activate('chat')
  expect(turns(conversation)).toEqual([1, 2, 3])
  conversation.activate('trajectory')
  expect([...conversation.target('trajectory').getSnapshot()!.eventLocations.keys()].some(seq => seq < 13)).toBe(true)
  conversation.setInheritedHistoryFolded(true)
  expect(conversation.snapshot.getSnapshot().inheritedHistoryFolded).toBe(true)
  expect(turns(conversation)).toEqual([3])
  const snapshot = conversation.target('chat').getSnapshot()!
  expect(snapshot.nodes.values().some(node => node.anchorSeq === 13)).toBe(true)
  expect(snapshot.nodes.values().every(node => node.anchorSeq >= 13)).toBe(true)
  expect([...conversation.target('trajectory').getSnapshot()!.eventLocations.keys()].every(seq => seq >= 13)).toBe(true)
  expect(reference.binding.eventSource.getSnapshot().entries).toHaveLength(21)
  conversation.setInheritedHistoryFolded(false)
  expect(conversation.snapshot.getSnapshot().inheritedHistoryFolded).toBe(false)
  expect(turns(conversation)).toEqual([1, 2, 3])
}, 60_000)

test('F58 preserves a fold requested before retention without hiding own history when its divider is not loaded', async ({ mock, start }) => {
  seed(mock, turn(15, 3), true)
  mock.load({ unary: { 'session/page': { ok: true, value: { hasMore: false, records: [
    ...turn(0, 1),
    { type: 'session/end-seed', seq: SessionSeq(6), time: 6, data: { inherited: true } } satisfies SessionEvent,
    ...turn(7, 2),
    { type: 'session/end-seed', seq: SessionSeq(13), time: 13, data: { inherited: true } } satisfies SessionEvent,
    { type: 'session/end-seed', seq: SessionSeq(14), time: 14, data: {} } satisfies SessionEvent,
  ].map(event => ({ type: 'event', event })) } } } })
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using work = client.ctx.sessions.retain(SID, { source: 'controllerOperation' })
  await work.ready
  const conversation = client.ctx.uiConversation.binding(work.binding)
  conversation.activate('chat')
  conversation.setInheritedHistoryFolded(true)
  using view = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await view.ready
  expect(turns(conversation)).toEqual([3])
  expect(conversation.snapshot.getSnapshot().inheritedHistoryFolded).toBe(false)
  await view.binding.session.loadOlder()
  expect(turns(conversation)).toEqual([1, 2, 3])
  expect(conversation.snapshot.getSnapshot().inheritedHistoryFolded).toBe(false)
  conversation.setInheritedHistoryFolded(false)
  conversation.setInheritedHistoryFolded(true)
  expect(turns(conversation)).toEqual([3])
  expect(conversation.snapshot.getSnapshot().inheritedHistoryFolded).toBe(true)
}, 60_000)

test('F58 retains only the tail page in the visible window and pages buffered history back in original order', async ({ mock, start }) => {
  const events = Array.from({ length: 60 }, (_, index) => turn(index * 6, index + 1)).flat()
  seed(mock, events.slice(180), true)
  mock.load({ unary: { 'session/page': { ok: true, value: { hasMore: false,
    records: events.slice(0, 180).map(event => ({ type: 'event', event })),
  } } } })
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using work = client.ctx.sessions.retain(SID, { source: 'controllerOperation' })
  using view = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await Promise.all([work.ready, view.ready])
  const { session, eventSource } = work.binding
  const conversation = client.ctx.uiConversation.binding(work.binding)
  conversation.activate('chat')
  await session.loadOlder()
  expect(eventSource.getSnapshot().entries).toHaveLength(360)
  view.release()
  expect(eventSource.getSnapshot().entries[0]?.event.seq).toBe(210)
  expect(eventSource.getSnapshot().entries).toHaveLength(150)
  expect(session.getSnapshot().hasMore).toBe(true)
  expect(turns(conversation)).toEqual([])
  using returned = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await returned.ready
  expect(turns(conversation)[0]).toBe(36)
  await session.loadOlder()
  expect(eventSource.getSnapshot().entries[0]?.event.seq).toBe(60)
  await session.loadOlder()
  expect(eventSource.getSnapshot().entries.map(entry => entry.event.seq)).toEqual(Array.from({ length: 360 }, (_, index) => index))
  expect(session.getSnapshot().hasMore).toBe(false)
  expect(turns(conversation)).toHaveLength(60)
  expect(mock.log.requests('session/page')).toHaveLength(1)
}, 60_000)

test('F58 defers trimming until a pending older page settles and can jump through the buffered result', async ({ mock, start }) => {
  const events = Array.from({ length: 60 }, (_, index) => turn(index * 6, index + 1)).flat()
  seed(mock, events.slice(180), true)
  const pending = Promise.withResolvers<{ ok: true; value: SessionPage }>()
  const answer = { ok: true as const, value: { hasMore: false,
    records: events.slice(0, 180).map(event => ({ type: 'event' as const, event })),
  } }
  onTestFinished(() => { pending.resolve(answer) })
  mock.load({ unary: { 'session/page': () => pending.promise } })
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using work = client.ctx.sessions.retain(SID, { source: 'controllerOperation' })
  using view = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await Promise.all([work.ready, view.ready])
  const { session, eventSource } = work.binding
  const older = session.loadOlder()
  await vi.waitFor(() => { expect(mock.log.requests('session/page')).toHaveLength(1) })
  view.release()
  pending.resolve(answer)
  await older
  expect(eventSource.getSnapshot().entries[0]?.event.seq).toBe(210)
  using returned = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await returned.ready
  await session.loadThrough(SessionSeq(0))
  expect(eventSource.getSnapshot().entries.map(entry => entry.event.seq)).toEqual(Array.from({ length: 360 }, (_, index) => index))
  expect(session.getSnapshot().hasMore).toBe(false)
  expect(mock.log.requests('session/page')).toHaveLength(1)
}, 60_000)

test('F58 discards buffered pages when resync replaces the journal and never replays stale history', async ({ mock, start }) => {
  const events = Array.from({ length: 60 }, (_, index) => turn(index * 6, index + 1)).flat()
  seed(mock, events.slice(180), true)
  mock.load({ unary: { 'session/page': { ok: true, value: { hasMore: false,
    records: events.slice(0, 180).map(event => ({ type: 'event', event })),
  } } } })
  const client = await start()
  await vi.waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
  using work = client.ctx.sessions.retain(SID, { source: 'controllerOperation' })
  using view = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await Promise.all([work.ready, view.ready])
  const session = work.binding.session as Session
  await session.loadOlder()
  view.release()
  expect(work.binding.eventSource.getSnapshot().entries[0]?.event.seq).toBe(210)
  seed(mock, turn(360, 61))
  await session.resync()
  using returned = client.ctx.sessions.retain(SID, { source: 'mainView', facets: { conversation: true } })
  await returned.ready
  await session.loadThrough(SessionSeq(0))
  expect(work.binding.eventSource.getSnapshot().entries.map(entry => entry.event.seq)).toEqual([360, 361, 362, 363, 364, 365])
  expect(session.getSnapshot().hasMore).toBe(false)
  expect(mock.log.requests('session/page')).toHaveLength(1)
  expect(mock.log.requests('session/follow')).toHaveLength(2)
}, 60_000)
