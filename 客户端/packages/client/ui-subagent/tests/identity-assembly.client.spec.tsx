// @vitest-environment jsdom
/** Delegation annotations through the shipped Web Loader and bundled resource provider. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import * as ReactDom from 'react-dom'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { ClientRoster, TestClient, webApp, remoteDefaultResponses, type ClientPluginModule } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { RemoteMock } from '@deepseek-ai/dsh-remote-mock'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type { SessionFollowRequest, SessionProjectionValues } from '@deepseek-ai/dsh-api-session-controller/types'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { ExpertIdentityEntry } from '../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/lib/agent-identity.js'
import type {} from '../src/types.ts'
import { LocaleSettingsSchema } from '@deepseek-ai/dsh-client-locale/src/locale-settings.ts'

const PARENT = 'identity-parent' as SessionId
const CHILD = 'identity-child' as SessionId
const OTHER = 'identity-other' as SessionId
const UNKNOWN = 'identity-unknown' as SessionId
const BUNDLE = 'bailan-expert-orchestrator'
const address = 'dsh-resource://expert-identity/parent/' + PARENT
const source = readFileSync(resolve(import.meta.dirname, '../../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/lib/client.js'), 'utf8')

function bundledModule(): ClientPluginModule {
  let result: ClientPluginModule | undefined
  type BundleFactory = (require: (id: string) => object) => ClientPluginModule
  runInNewContext(source, { window: { __ModuleLoader__: { load({ factory }: { factory: BundleFactory }) {
    result = factory((id) => {
      if (id === 'react') return React
      if (id === 'react-dom') return ReactDom
      if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
      throw new Error('Unexpected bundle import: ' + id)
    })
  } } }, document, URL, AbortController, Error })
  if (result === undefined) throw new Error('Bundle did not register')
  return result
}

afterEach(() => { localStorage.clear() })

test('streams authoritative names, preserves child keys, hides failures and removes identity on unload', async () => {
  const mock = RemoteMock.create().load(remoteDefaultResponses)
  let preference = 'en'
  let revision = 0
  const localeNamespace = () => ({ ns: 'locale', schema: LocaleSettingsSchema.toJSON(), value: { preference }, autoGenerate: true, applies: 'live', secrets: [], revision })
  const catalog: SessionProjectionValues = { subagentCatalog: [CHILD, OTHER, UNKNOWN].map((id, index) => ({
    id, mode: index === 0 ? 'continuable' as const : 'one-shot' as const, label: 'expert:misleading', createdAt: index + 1,
  })) }
  mock.load({ unary: {
    'settings/describe': () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [localeNamespace()] } }),
    'settings/mutate': (_ns: string, operations: { value: string }[]) => { preference = operations[0]!.value; revision++; return { ok: true, value: localeNamespace() } },
    'session/list': { ok: true, value: { items: [
      { sessionId: PARENT, updatedAt: 1, running: true, blank: false, agentAvailable: true, projections: { kind: 'sequenced', asOfSeq: -1, values: catalog } },
      ...[CHILD, OTHER, UNKNOWN].map(sessionId => ({ sessionId, parentSessionId: PARENT, origin: 'subagent', updatedAt: 1, running: sessionId === CHILD, blank: false, agentAvailable: sessionId === CHILD })),
    ] } } }, stream: {
    'session/follow': ([request], stream) => {
      const input = request as SessionFollowRequest
      const id = input.address.kind === 'session' ? input.address.sessionId : input.address.childSessionId
      stream.push({ type: 'snapshot',
        header: { id, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false,
          ...(id === PARENT ? {} : { parentSession: PARENT, origin: 'subagent' }) },
        cursor: -1, records: [], hasMore: false,
        projections: { asOfSeq: -1, values: id === PARENT ? catalog : { subagent: { mode: 'one-shot', label: 'expert:misleading', seq: 0 } } },
        assistantStream: { revision: 0 },
      })
    },
  } })
  const job: JobView = { id: 'identity-batch' as JobView['id'], owner: PARENT, kind: 'expert', label: 'Background batch', status: 'running', startedAt: 1, output: { total: 0, earliest: 0 } }
  mock.load({ stream: { 'job/list': (_args, stream) => { stream.push({ type: 'rows', jobs: [job] }) } } })
  const bundle = bundledModule()
  const base = webApp.closure(['@deepseek-ai/dsh-client-ui-subagent', '@deepseek-ai/dsh-client-ui-jobs', '@deepseek-ai/dsh-client-ui-layout'])
  const roster = ClientRoster.of([...base.rows, { name: BUNDLE, inject: [], immediately: false }])
  const plugin: ClientPluginModule = { ...(bundle.inject === undefined ? {} : { inject: bundle.inject }), apply(ctx) {
    mock.load({ stream: { 'expertIdentity/watch': () => {} }, unary: {
      'expertIdentity/read': { ok: true, value: null },
      'expertSources/getComposerState': { ok: true, value: { revision: 0, catalog: false, experts: [], teams: [], selection: { teamId: null, experts: [] }, maxMembers: 4, maxTeams: 4 } },
    } })
    return bundle.apply(ctx)
  } }
  const client = await TestClient.start({ roster, provide: { [BUNDLE]: plugin } }, mock)
  const container = document.createElement('div')
  document.body.append(container)
  let unmount: (() => void) | undefined
  try {
    await act(async () => { client.ctx.uiWorkspace.openSession(PARENT) })
    await waitFor(() => { expect(client.ctx.sessions.binding(PARENT)?.session.getSnapshot().openState).toBe('open') })
    await act(async () => { unmount = client.ctx.uiRenderer.mount(container); client.ctx.locale.setLocale('en') })
    fireEvent.click(screen.getByRole('button', { name: /1 subagent running/ }))
    await waitFor(() => { expect(screen.getAllByText('Loading identity…')).toHaveLength(3) })
    const identity: ExpertIdentityEntry = { parentId: PARENT, childId: CHILD, source: 'source-a', file: 'review.md', name: 'Reviewer', title: null, jobId: job.id }
    await act(async () => {
      mock.streams.push('expertIdentity/watch', { entries: [identity, { ...identity, childId: OTHER, source: 'source-b' }] })
      await mock.streams.drained('expertIdentity/watch')
    })
    await waitFor(() => { expect(screen.getByText('Reviewer · source-a/review.md')).toBeTruthy() })
    expect(screen.getByText('Reviewer · source-b/review.md')).toBeTruthy()
    expect(screen.getByText('Identity unknown')).toBeTruthy()
    expect(mock.log.streams('expertIdentity/watch')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '1 background job' }))
    const list = screen.getByRole('list', { name: 'Background jobs' })
    expect(within(list).getByText('Reviewer · source-a/review.md')).toBeTruthy()
    expect(within(list).getByText('Reviewer · source-b/review.md')).toBeTruthy()
    expect(mock.log.streams('expertIdentity/watch')).toHaveLength(1)
    await act(async () => {
      mock.streams.push('job/list', { type: 'rows', jobs: [{ ...job, status: 'completed', finishedAt: 10 }] })
      await mock.streams.drained('job/list')
    })
    await waitFor(() => { expect(within(list).getByText('completed')).toBeTruthy() })
    expect(within(list).getByText('Reviewer · source-a/review.md')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '1 background job' }))
    const current = document.querySelector('[data-expert-child-id]')
    await act(async () => {
      mock.streams.push('expertIdentity/watch', { entries: [{ ...identity, name: 'Updated' }, { ...identity, childId: OTHER, source: 'source-b' }] })
      await mock.streams.drained('expertIdentity/watch')
    })
    await waitFor(() => { expect(screen.getByText('Updated · source-a/review.md')).toBeTruthy() })
    expect(document.querySelector('[data-expert-child-id]')).toBe(current)
    await act(async () => { mock.streams.fail('expertIdentity/watch', new RemoteStreamCarrierError('Carrier lost')) })
    await waitFor(() => { expect(screen.getAllByText('Identity unavailable')).toHaveLength(3) })
    expect(screen.queryByText('Updated · source-a/review.md')).toBeNull()
    expect(client.ctx.resources.source(address).getSnapshot().value).toBeDefined()
    await waitFor(() => { expect(mock.log.streams('expertIdentity/watch')).toHaveLength(2) })
    await act(async () => {
      mock.streams.push('expertIdentity/watch', { entries: [identity] })
      await mock.streams.drained('expertIdentity/watch')
    })
    await waitFor(() => { expect(screen.getByText('Reviewer · source-a/review.md')).toBeTruthy() })
    await act(async () => { mock.streams.fail('expertIdentity/watch', new Error('terminal failure')) })
    await waitFor(() => { expect(screen.getAllByText('Identity unavailable')).toHaveLength(3) })
    await act(async () => { client.ctx.locale.setLocale('zh') })
    expect(screen.getAllByText('身份暂不可用')).toHaveLength(3)
    const historyReference = client.ctx.sessions.retain({ parentSessionId: PARENT, childSessionId: OTHER, mode: 'one-shot' }, { source: 'controllerOperation' })
    try {
      await act(async () => { await historyReference.ready; client.ctx.uiWorkspace.openSession({ parentSessionId: PARENT, childSessionId: OTHER, mode: 'one-shot' }) })
      await waitFor(() => { expect(document.querySelector('header [data-child-session-id=identity-other]')).not.toBeNull() })
      expect(document.querySelector('header [data-child-session-id=identity-other]')?.textContent).toBe('正在读取身份…')
      await act(async () => {
        mock.streams.push('expertIdentity/watch', { entries: [{ ...identity, childId: OTHER, source: 'source-b' }] })
        await mock.streams.drained('expertIdentity/watch')
      })
      await waitFor(() => { expect(document.querySelector('header [data-child-session-id=identity-other]')?.textContent).toBe('Reviewer · source-b/review.md') })
    } finally { historyReference.release() }
    await act(async () => { await client.unload(BUNDLE) })
    expect(document.querySelector('[data-delegation-identity]')).toBeNull()
    expect(client.ctx.resources.source(address).getSnapshot().status).toBe('none')
    expect(client.ctx.sessions.list.getSnapshot().projectionsBySession[PARENT]?.values.subagentCatalog).toHaveLength(3)
  } finally {
    await act(async () => { unmount?.() })
    container.remove()
    await client.dispose()
  }
}, 180_000)
