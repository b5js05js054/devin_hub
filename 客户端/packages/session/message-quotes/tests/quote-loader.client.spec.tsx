// @vitest-environment jsdom
/** Quote input and transcript output through the production Client Loader. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load } from 'js-yaml'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect } from 'vitest'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import type { TestClient } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/test-client.ts'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { LocaleSettingsSchema } from '@deepseek-ai/dsh-client-locale/src/locale-settings.ts'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'

const SID = SessionId('quote-loader')
const yaml: unknown = load(readFileSync(resolve(import.meta.dirname, 'fixtures/quote-loader/cordis.yml'), 'utf8'))
if (!Array.isArray(yaml)) throw new Error('Quote fixture must contain Loader rows')
const rows = yaml.map((row: unknown) => {
  if (typeof row !== 'object' || row === null || !('name' in row) || typeof row.name !== 'string') throw new Error('Quote fixture row must name a Client plugin')
  return { name: row.name, inject: [], immediately: row.name === '@deepseek-ai/dsh-client-modules' }
})
const test = createClientTest({ roster: ClientRoster.of(rows) }).extend<{
  mountQuotes: () => Promise<{ client: TestClient; container: HTMLElement }>
}>({
  mountQuotes: async ({ start }, use) => {
    // jsdom omits Range geometry; this fixture observes quote editing, not scroll placement.
    const geometry = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect() })
    let unmount: (() => void) | undefined
    const container = document.createElement('div')
    document.body.append(container)
    try {
      await use(async () => {
        const client = await start()
        await waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
        await act(async () => { client.ctx.uiWorkspace.openSession(SID) })
        await waitFor(() => { expect(client.ctx.sessions.binding(SID)?.session.getSnapshot().openState).toBe('open') })
        await act(async () => { unmount = client.ctx.uiRenderer.mount(container); client.ctx.locale.setLocale('en') })
        return { client, container }
      })
    } finally {
      await act(async () => { unmount?.() })
      container.remove()
      localStorage.clear()
      if (geometry === undefined) Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
      else Object.defineProperty(Range.prototype, 'getBoundingClientRect', geometry)
    }
  },
})

const events: SessionEvent[] = [
  { type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } },
  { type: 'step/start', seq: SessionSeq(1), time: 2, data: { turn: 1, step: 1 } },
  { type: 'user/message', seq: SessionSeq(2), time: 3, surfaceOp: 'append', data: {
    id: MessageId('quoted-user'), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'before\n\n> @literal.ts /review **literal**\n\nafter' }],
  } },
  { type: 'assistant/message', seq: SessionSeq(3), time: 4, surfaceOp: 'append', data: {
    turn: 1, step: 1, stream: [], message: { id: MessageId('quote-reply'), role: 'assistant',
      source: { kind: 'model', provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: 'Only select this excerpt.' }] },
  } },
  { type: 'step/end', seq: SessionSeq(4), time: 5, data: { turn: 1, step: 1 } },
  { type: 'turn/end', seq: SessionSeq(5), time: 6, data: { turn: 1, reason: { kind: 'completed' } } },
]

test('mounts literal UserText quotes and atomic selection input, and removes all plugin contributions on unload', async ({ mock, mountQuotes }) => {
  let preference = 'en'
  let revision = 0
  const localeNamespace = () => ({ ns: 'locale', schema: LocaleSettingsSchema.toJSON(), value: { preference }, autoGenerate: true, applies: 'live', secrets: [], revision })
  mock.load({ unary: {
    'settings/describe': () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [localeNamespace()] } }),
    'settings/mutate': (_ns: string, operations: { value: string }[]) => {
      preference = operations[0]!.value
      revision++
      return { ok: true, value: localeNamespace() }
    },
    'session/list': { ok: true, value: { items: [{ sessionId: SID, updatedAt: 6, running: false, blank: false, agentAvailable: true }] } },
    'session/prompt': { ok: true, value: { accepted: true } },
  }, stream: {
    'session/follow': (_args, stream) => { stream.push({ type: 'snapshot',
      header: { id: SID, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false },
      cursor: SessionSeq(5), records: events.map(event => ({ type: 'event', event })), hasMore: false,
      projections: { asOfSeq: SessionSeq(5), values: {} }, assistantStream: { revision: 0 },
    }) },
  } })
  const { client, container } = await mountQuotes()
  const reply = await screen.findByText('Only select this excerpt.')
  expect(container.querySelector('[data-quote-preview-text]')?.textContent, JSON.stringify({
    rules: client.ctx.uiConversation.userText.entries().map(rule => rule.id),
    renderers: client.ctx.slots.entries('conversation.user.text.node').map(entry => entry.options.key),
    nodes: client.ctx.uiConversation.userText.createEvaluator()({ text: 'before\n\n> @literal.ts /review **literal**\n\nafter', facts: {} }),
    text: container.textContent,
  })).toBe('@literal.ts /review **literal**')
  expect(container.querySelector('[data-quote-preview] [data-ref-chip]')).toBeNull()
  const shell = client.ctx.conversation.input.for(client.ctx.sessions.binding(SID)!.ctx)
  await act(async () => { shell.setDraft('Keep my draft') })
  const selection = document.getSelection()!
  selection.setBaseAndExtent(reply.firstChild!, 12, reply.firstChild!, 25)
  fireEvent(document, new Event('selectionchange'))
  fireEvent.click(await screen.findByRole('button', { name: 'Quote selected text' }))
  expect(container.querySelector('[data-composer-quote]')).not.toBeNull()
  expect(shell.state.getSnapshot().draft).toContain('Keep my draft')
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => { expect(mock.log.calls('session/prompt')).toHaveLength(1) })
  expect(mock.log.calls('session/prompt')[0]?.args).toContainEqual(expect.objectContaining({
    content: [{ type: 'text', text: 'Keep my draft\n\n> this excerpt.' }],
  }))
  await act(async () => { await client.unload('@deepseek-ai/dsh-message-quotes') })
  expect(container.querySelector('[data-quote-preview]')).toBeNull()
  selection.setBaseAndExtent(reply.firstChild!, 12, reply.firstChild!, 25)
  fireEvent(document, new Event('selectionchange'))
  expect(screen.queryByRole('button', { name: 'Quote selected text' })).toBeNull()
  expect(client.ctx.slots.entries('conversation.quote.selection')).toHaveLength(0)
  expect(client.ctx.slots.entries('conversation.user.text.node').some(entry => entry.options.key === 'quote')).toBe(false)
}, 60_000)
