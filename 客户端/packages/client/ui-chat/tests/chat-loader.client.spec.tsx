// @vitest-environment jsdom
/** Chat output through the production Client Loader and authoritative Session-follow records. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { load } from 'js-yaml'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, onTestFinished, vi } from 'vitest'
import type { RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { LocaleSettingsSchema } from '@deepseek-ai/dsh-client-locale/src/locale-settings.ts'
// Preload real namespaces outside the test timer; TestClient imports these same modules through its Loader table.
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
import '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import '@deepseek-ai/dsh-client-ui-workspace/client'
import '@deepseek-ai/dsh-typert-registry/client'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'

const SID = SessionId('chat-loader')
const yaml: unknown = load(readFileSync(pathToFileURL(resolve(import.meta.dirname, 'fixtures/chat-loader/cordis.yml')), 'utf8'))
if (!Array.isArray(yaml)) throw new Error('Chat fixture must contain Loader rows')
const rows = yaml.map((row: unknown) => {
  if (typeof row !== 'object' || row === null || !('name' in row) || typeof row.name !== 'string') {
    throw new Error('Chat fixture row must name its Client plugin')
  }
  return { name: row.name, inject: [], immediately: row.name === '@deepseek-ai/dsh-client-modules' }
})
const FENCE_PLUGIN = '@deepseek-ai/dsh-client-chat-fence-test'

function CustomFence({ lang, code, meta, streaming, sessionId, children }: PropsRuntime<'conversation.chat.markdown.fence'>) {
  if (code === 'broken') throw new Error('Fixture fence cannot render this content')
  return <figure aria-label={lang} data-fence-session={sessionId}><figcaption>{meta}</figcaption>
    <pre>{code}</pre><output>{String(streaming)}</output>{children}</figure>
}

function SessionAside({ sessionId }: PropsRuntime<'conversation.chat.aside'>) {
  return <aside aria-label="Loader session aside">{sessionId}</aside>
}

const test = createClientTest({ roster: ClientRoster.of(rows), provide: {
  [FENCE_PLUGIN]: {
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
        name: 'conversation.chat.markdown.fence', key: 'custom', id: 'fixture.custom',
      }, CustomFence))
      ctx.slots.inject('conversation.chat.aside', () => ctx.slots.register({
        name: 'conversation.chat.aside', id: 'fixture.aside',
      }, SessionAside))
    },
  },
} }).extend<{ mountChat: () => Promise<HTMLElement> }>({
  mountChat: async ({ start }, use) => {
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
        return container
      })
    } finally {
      await act(async () => { unmount?.() })
      container.remove()
      localStorage.clear()
    }
  },
})

function messages(first: string, final = 'Final answer'): SessionEvent[] {
  return [
    { type: 'turn/start', seq: SessionSeq(0), time: 1_000, data: { turn: 1 } },
    { type: 'step/start', seq: SessionSeq(1), time: 1_001, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', seq: SessionSeq(2), time: 1_002, surfaceOp: 'append', data: {
      turn: 1, step: 1, stream: [], message: { id: MessageId('first-reply'), role: 'assistant',
        source: { kind: 'model', provider: 'fixture', model: 'fixture' },
        content: [{ type: 'reasoning', text: 'Inspect the repository' }, { type: 'text', text: first }],
      },
    } },
    { type: 'step/end', seq: SessionSeq(3), time: 1_003, data: { turn: 1, step: 1 } },
    { type: 'step/start', seq: SessionSeq(4), time: 1_004, data: { turn: 1, step: 2 } },
    { type: 'assistant/message', seq: SessionSeq(5), time: 1_005, surfaceOp: 'append', data: {
      turn: 1, step: 2, stream: [], message: { id: MessageId('final-reply'), role: 'assistant',
        source: { kind: 'model', provider: 'fixture', model: 'fixture' }, content: [{ type: 'text', text: final }],
      },
    } },
    { type: 'step/end', seq: SessionSeq(6), time: 1_006, data: { turn: 1, step: 2 } },
    { type: 'turn/end', seq: SessionSeq(7), time: 5_000, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
}

function seed(mock: RemoteMock, events: SessionEvent[]): void {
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
    'session/list': { ok: true, value: { items: [
      { sessionId: SID, updatedAt: 5_000, running: false, blank: false, agentAvailable: true },
    ] } },
  }, stream: {
    'session/follow': (_args, stream) => { stream.push({ type: 'snapshot',
      header: { id: SID, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false },
      cursor: SessionSeq(7), records: events.map(event => ({ type: 'event', event })), hasMore: false,
      projections: { asOfSeq: SessionSeq(7), values: {} }, assistantStream: { revision: 0 },
    }) },
  } })
}

test('keeps every Assistant reply visible when the completed Turn process is collapsed', async ({ mock, mountChat }) => {
  seed(mock, messages('Earlier reply'))
  const container = await mountChat()
  const earlier = await screen.findByText('Earlier reply')
  expect(earlier.closest('[hidden]')).toBeNull()
  expect(screen.getByText('Final answer').closest('[hidden]')).toBeNull()
  const toggle = container.querySelector<HTMLButtonElement>('[data-turn-process]')
  expect(toggle).not.toBeNull()
  expect(toggle?.getAttribute('aria-expanded')).toBe('false')
  const reasoning = screen.getByText('Inspect the repository').closest('[data-chat-node-key]')!
  expect(reasoning.getAttribute('hidden')).toBe('until-found')
  fireEvent.click(toggle!)
  expect(earlier.closest('[hidden]')).toBeNull()
  expect(reasoning.getAttribute('hidden')).toBeNull()
  fireEvent.click(toggle!)
  expect(earlier.closest('[hidden]')).toBeNull()
  expect(reasoning.getAttribute('hidden')).toBe('until-found')
}, 180_000)

test('renders the built-in math, diff, and patch layers and removes them when Chat unloads', async ({ mock, start, mountChat }) => {
  const diff = '--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+new'
  seed(mock, messages('```math\nx^2\n```\n\n```diff\n' + diff + '\n```\n\n```patch\n' + diff + '\n```'))
  const client = await start()
  const container = await mountChat()
  expect(container.querySelector('.katex-display')).not.toBeNull()
  const diffs = [...container.querySelectorAll('[data-slot="conversation.chat.markdown.fence"] pre code')]
  expect(diffs.map(code => code.textContent)).toEqual([diff, diff])
  expect(diffs.every(code => code.querySelectorAll(':scope > .line').length === 5)).toBe(true)
  expect(screen.getByText('Final answer').closest('[hidden]')).toBeNull()
  await act(async () => { await client.unload('@deepseek-ai/dsh-client-ui-chat') })
  expect(client.ctx.slots.entries('conversation.chat.markdown.fence')).toHaveLength(0)
}, 180_000)

test('isolates crashed fences and disposes custom language and Session aside contributions', async ({ mock, start, mountChat }) => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  seed(mock, messages('Before\n\n```CUSTOM title=example\nworking\n```\n\n```custom\nbroken\n```\n\nAfter'))
  const client = await start()
  const container = await mountChat()
  const rendered = screen.getByRole('figure', { name: 'custom' })
  expect(rendered.getAttribute('data-fence-session')).toBe(SID)
  expect(rendered.querySelector('figcaption')?.textContent).toBe('title=example')
  expect(rendered.querySelector('output')?.textContent).toBe('false')
  expect([...container.querySelectorAll('pre code')].map(code => code.textContent)).toContain('broken')
  expect(screen.getByText('After').closest('[hidden]')).toBeNull()
  const reports = () => errors.mock.calls.filter(([message]) => String(message).includes("slot entry crashed in 'conversation.chat.markdown.fence'"))
  expect(reports()).toHaveLength(1)
  await act(async () => { client.ctx.locale.setLocale('zh') })
  expect(reports()).toHaveLength(1)
  expect(screen.getByRole('figure', { name: 'custom' })).toBe(rendered)
  const aside = screen.getByRole('complementary', { name: 'Loader session aside' })
  expect(aside.closest('[data-chat-aside]')).not.toBeNull()
  expect(aside.closest('[data-chat-flow]')).toBeNull()
  await act(async () => { await client.reload(FENCE_PLUGIN) })
  expect(reports()).toHaveLength(2)
  expect(screen.getByRole('figure', { name: 'custom' })).not.toBe(rendered)
  await act(async () => { await client.unload(FENCE_PLUGIN) })
  expect(screen.queryByRole('figure', { name: 'custom' })).toBeNull()
  expect(screen.queryByRole('complementary', { name: 'Loader session aside' })).toBeNull()
  expect([...container.querySelectorAll('pre code')].map(code => code.textContent)).toEqual(['working', 'broken'])
}, 180_000)

