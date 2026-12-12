// @vitest-environment jsdom
/** Sidebar resource references release UI holds without touching Host history or running work. */
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { expect, it, onTestFinished } from 'vitest'
import { UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation/assembly.ts'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { sidechatResourceProvider } from '../src/client/resource.ts'

it('retains the child conversation until tab release and can reopen it without erasing its draft', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const uiConversation = new UiConversation(runtime.ctx, runtime.sessions)
  const source = await runtime.sessions.add({ id: 'main' })
  const child = await runtime.sessions.add({ id: 'side' })
  const controller = new AbortController()
  const provider = sidechatResourceProvider(runtime.sessions, uiConversation)
  const stream = provider.open('dsh-resource://sidechat/session/side', { signal: controller.signal })[Symbol.asyncIterator]()
  const first = await stream.next()
  expect(first.value).toMatchObject({ ok: true, value: { sessionId: child } })
  const held = runtime.sessions.retainInfo(child).getSnapshot()
  expect(held.retainedBy.sidechat).toBe(1)
  expect(held.retainedFacets?.conversation).toBe(1)
  controller.abort()
  await stream.next()
  expect(runtime.sessions.retainInfo(child).getSnapshot().retainedBy.sidechat ?? 0).toBe(0)
  expect(runtime.sessions.list.getSnapshot().byId[source]).toBeDefined()
  expect(runtime.sessions.list.getSnapshot().byId[child]).toBeDefined()
  await runtime.dispose()
})

it('unfolds synchronously on abort without an older occurrence unfolding a same-tick reopen', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const uiConversation = new UiConversation(runtime.ctx, runtime.sessions)
  const child = await runtime.sessions.add({ id: 'folded-child', events: [
    { type: 'event', event: { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } } },
    { type: 'event', event: { type: 'turn/end', seq: SessionSeq(1), time: 1, data: { turn: 1, reason: { kind: 'completed' } } } },
    { type: 'event', event: { type: 'session/end-seed', seq: SessionSeq(2), time: 2, data: { inherited: true } } },
  ] })
  using work = runtime.sessions.retain(child, { source: 'testOperation' })
  const provider = sidechatResourceProvider(runtime.sessions, uiConversation)
  const firstController = new AbortController()
  const first = provider.open('dsh-resource://sidechat/session/folded-child', { signal: firstController.signal })[Symbol.asyncIterator]()
  expect((await first.next()).value).toMatchObject({ ok: true })
  const binding = uiConversation.binding(work.binding)
  expect(binding.snapshot.getSnapshot().inheritedHistoryFolded).toBe(true)
  firstController.abort()
  expect(binding.snapshot.getSnapshot().inheritedHistoryFolded).toBe(false)
  const secondController = new AbortController()
  const second = provider.open('dsh-resource://sidechat/session/folded-child', { signal: secondController.signal })[Symbol.asyncIterator]()
  expect((await second.next()).value).toMatchObject({ ok: true })
  await first.next()
  expect(binding.snapshot.getSnapshot().inheritedHistoryFolded).toBe(true)
  secondController.abort()
  await second.next()
  expect(binding.snapshot.getSnapshot().inheritedHistoryFolded).toBe(false)
  expect(runtime.sessions.retainInfo(child).getSnapshot().retainedFacets).toBeUndefined()
})
