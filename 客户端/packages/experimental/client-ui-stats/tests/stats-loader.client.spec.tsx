// @vitest-environment jsdom
/** Keyless user-visible Statistics replay through the real cordis.yml Client Loader. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load } from 'js-yaml'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect } from 'vitest'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { LocaleSettingsSchema } from '@deepseek-ai/dsh-client-locale/src/locale-settings.ts'
import { events } from './fixtures/events.ts'

const SID = SessionId('stats-loader')
const yaml: unknown = load(readFileSync(resolve(import.meta.dirname, 'fixtures/cordis.yml'), 'utf8'))
if (!Array.isArray(yaml)) throw new Error('Statistics fixture must contain Loader rows')
const rows = yaml.map((row: unknown) => {
  if (typeof row !== 'object' || row === null || !('name' in row) || typeof row.name !== 'string') throw new Error('Statistics fixture row must name a plugin')
  return { name: row.name, inject: [], immediately: row.name === '@deepseek-ai/dsh-client-modules' }
})
const test = createClientTest({ roster: ClientRoster.of(rows) })

test('shows measured step rows and switches language without any model request', async ({ mock, start }) => {
  let preference = 'en'
  let revision = 0
  const localeNamespace = () => ({
    ns: 'locale', schema: LocaleSettingsSchema.toJSON(), value: { preference },
    autoGenerate: true, applies: 'live' as const, secrets: [], revision,
  })
  mock.load({ unary: {
    'settings/describe': () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [localeNamespace()] } }),
    'settings/mutate': (_ns: string, operations: { value: string }[]) => {
      preference = operations[0]!.value
      revision += 1
      return { ok: true, value: localeNamespace() }
    },
    'session/list': { ok: true, value: { items: [{ sessionId: SID, updatedAt: 2500, running: false, blank: false, agentAvailable: true }] } },
  }, stream: {
    'session/follow': (_args, stream) => { stream.push({ type: 'snapshot',
      header: { id: SID, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false },
      cursor: SessionSeq(8), records: events.map(event => ({ type: 'event', event })), hasMore: false,
      projections: { asOfSeq: SessionSeq(8), values: {} }, assistantStream: { revision: 0 },
    }) },
  } })
  const client = await start()
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  try {
    await waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SID]).toBeDefined() })
    await act(async () => { client.ctx.uiWorkspace.openSession(SID) })
    await waitFor(() => { expect(client.ctx.sessions.binding(SID)?.session.getSnapshot().openState).toBe('open') })
    await act(async () => { client.ctx.locale.setLocale('en'); unmount = client.ctx.uiRenderer.mount(container) })
    fireEvent.click(await screen.findByRole('tab', { name: 'Statistics' }))
    const turn = await screen.findByRole('button', { name: /Turn 1/ })
    expect(screen.getByText('60.0%')).toBeDefined()
    fireEvent.click(turn)
    expect(screen.getByText('Step 1')).toBeDefined()
    expect(screen.getAllByText('100.0 tok/s').length).toBeGreaterThan(0)
    await act(async () => { client.ctx.locale.setLocale('ja') })
    expect(document.documentElement.lang).toBe('ja')
    expect(screen.getByText('最初のトークン')).toBeDefined()
  } finally {
    await act(async () => { unmount?.() })
    container.remove()
    localStorage.clear()
  }
}, 180_000)
