// @vitest-environment jsdom
import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { ClientRoster } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/roster.ts'
import { createClientTest } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/vitest.ts'
import type { TestClient } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/test-client.ts'
import type {} from '../src/client/index.ts'
import type { SessionFollowRequest, SessionProjectionValues } from '@deepseek-ai/dsh-api-session-controller/types'
import type { JobFollowRequest, JobListRequest, JobView } from '@deepseek-ai/dsh-api-job-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session/types'

const SESSION = SessionId('session-information')
const CHILD = SessionId('session-information-child')
const OTHER = SessionId('session-information-other')
const JOB: JobView = {
  id: 'panel-job' as JobView['id'], owner: SESSION, label: 'Render preview', kind: 'expert',
  status: 'running', startedAt: 1, output: { earliest: 0, total: 0 },
}
const HOST_JOB: JobView = {
  id: 'host-job' as JobView['id'], label: 'Host background work', kind: 'bash',
  status: 'running', startedAt: 1, output: { earliest: 0, total: 0 },
}
const CATALOG: SessionProjectionValues = {
  workingDirectory: 'C:/project/current',
  subagentCatalog: [{ id: CHILD, mode: 'continuable', label: 'Review child', createdAt: 1 }],
}
const CHECKS = '@deepseek-ai/dsh-client-panel-checks-test'
const FILES = '@deepseek-ai/dsh-client-panel-files-test'
const roster = ClientRoster.of([
  { name: CHECKS, inject: [], immediately: false },
  { name: FILES, inject: [], immediately: false },
  { name: '@deepseek-ai/dsh-client-modules', inject: [], immediately: true },
  ...[
    'api-gateway', 'api-job-controller', 'api-remote-access', 'api-session-controller', 'api-workspace-controller',
    'client-connection', 'client-file-upload', 'client-locale', 'client-resources', 'client-shortcuts',
    'client-ui-chat', 'client-ui-input-trigger', 'client-ui-conversation', 'client-ui-jobs', 'client-ui-layout', 'client-ui-renderer', 'client-ui-session',
    'client-ui-settings', 'client-ui-sidebar-right', 'client-ui-subagent', 'client-ui-theme', 'client-ui-workspace',
    'typert-registry',
  ].map(name => ({ name: '@deepseek-ai/dsh-' + name, inject: [], immediately: false })),
])
const test = createClientTest({ roster, provide: {
  [CHECKS]: {
    inject: ['slots', 'locale'],
    apply(ctx) {
      ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
        name: 'conversation.session.panel.section', id: 'checks-test', label: 'Checks', order: 20,
      }, () => <p>Checks are up to date</p>))
      const labels = { loading: '', failed: '', unknown: '', unnamed: '' }
      ctx.effect(() => ctx.locale.register('delegation-identity', { en: labels, zh: labels }))
      ctx.slots.registerFactory({ name: 'delegation.identity', scope: 'session', locale: 'delegation-identity' },
        ({ parentSessionId, childSessionId, jobId }) => parentSessionId === SESSION && (childSessionId === CHILD || jobId === JOB.id)
          ? <span>{childSessionId === CHILD ? 'Expert Reviewer' : 'Expert Render operator'}</span>
          : null)
    },
  },
  [FILES]: {
    inject: ['slots'],
    apply(ctx) {
      ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
        name: 'conversation.session.panel.section', id: 'files-test', label: 'Files', order: 10,
      }, () => <p>One file changed</p>))
    },
  },
} }).extend<{ selected: TestClient }>({
  selected: async ({ mock, start }, use) => {
    mock.load({
      unary: { 'session/list': { ok: true, value: { items: [
        { sessionId: SESSION, cwd: 'C:/original', updatedAt: 1, running: false, blank: false, agentAvailable: true,
          projections: { kind: 'sequenced', asOfSeq: -1, values: CATALOG } },
        { sessionId: CHILD, parentSessionId: SESSION, origin: 'subagent', updatedAt: 1, running: true, blank: false, agentAvailable: true },
        { sessionId: OTHER, cwd: 'C:/other', updatedAt: 0, running: false, blank: false, agentAvailable: false },
      ] } } },
      stream: {
        'job/list': ([request], stream) => {
          const { sessionId } = request as JobListRequest
          stream.push({ type: 'rows', jobs: sessionId === SESSION ? [JOB, HOST_JOB] : [] })
        },
        'job/follow': ([request], stream) => {
          const { sessionId, jobId } = request as JobFollowRequest
          if (sessionId !== SESSION || jobId !== JOB.id) throw new Error('Unexpected job observation target')
          stream.push({ type: 'opened', job: JOB, from: 0 })
          stream.push({ type: 'output', chunks: [{ at: 0, text: 'Preview rendered' }], next: 16 })
        },
        'session/follow': ([request], stream) => {
          const { address } = request as SessionFollowRequest
          const id = address.kind === 'session' ? address.sessionId : address.childSessionId
          stream.push({ type: 'snapshot',
            header: { id, cwd: id === OTHER ? 'C:/other' : 'C:/original', version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false,
              ...(id === CHILD ? { origin: 'subagent', parentSession: SESSION } : {}) },
            cursor: -1, records: [], hasMore: false,
            projections: { asOfSeq: -1, values: id === SESSION ? CATALOG : id === OTHER ? { workingDirectory: 'C:/other' } : {} },
            assistantStream: { revision: 0 },
          })
        },
      },
    })
    const client = await start()
    await waitFor(() => { expect(client.ctx.sessions.list.getSnapshot().byId[SESSION]).toBeDefined() })
    const container = document.createElement('div')
    document.body.append(container)
    let unmount: (() => void) | undefined
    try {
      await act(async () => { client.ctx.uiWorkspace.openSession(SESSION) })
      await waitFor(() => { expect(client.ctx.sessions.binding(SESSION)?.session.getSnapshot().openState).toBe('open') })
      await act(async () => { unmount = client.ctx.uiRenderer.mount(container) })
      await use(client)
    } finally {
      await act(async () => { unmount?.() })
      container.remove()
      localStorage.clear()
    }
  },
})

test('opens the selected Session’s information and returns focus on Escape', async ({ selected: _selected }) => {
  const trigger = await screen.findByRole('button', { name: 'Session information' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('complementary', { name: 'Session information' })).toBeNull()
  fireEvent.click(trigger)

  const panel = await screen.findByRole('complementary', { name: 'Session information' })
  const close = within(panel).getByRole('button', { name: 'Close session information' })
  expect(within(panel).getByText('C:/project/current')).toBeTruthy()
  expect(within(panel).queryByText('C:/original')).toBeNull()
  expect(trigger.getAttribute('aria-controls')).toBe(panel.id)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(close)

  fireEvent.keyDown(close, { key: 'Escape' })
  expect(screen.queryByRole('complementary', { name: 'Session information' })).toBeNull()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(trigger)
}, 60_000)

test('orders registered sections and removes a section when its plugin unloads', async ({ selected }) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Session information' }))
  const panel = within(await screen.findByRole('complementary', { name: 'Session information' }))
  const headings = () => panel.getAllByRole('heading', { level: 3 })
    .map(heading => heading.textContent).filter(title => title === 'Environment' || title === 'Files' || title === 'Checks')
  expect(headings()).toEqual(['Environment', 'Files', 'Checks'])

  fireEvent.click(panel.getByRole('button', { name: 'Move Checks up' }))
  expect(headings()).toEqual(['Environment', 'Checks', 'Files'])
  const down = panel.getByRole('button', { name: 'Move Checks down' })
  down.focus()
  fireEvent.click(down)
  expect(headings()).toEqual(['Environment', 'Files', 'Checks'])
  expect(document.activeElement).toBe(down)

  await act(async () => { await selected.unload(CHECKS) })
  expect(headings()).toEqual(['Environment', 'Files'])
  expect(panel.queryByText('Checks are up to date')).toBeNull()
  expect(panel.getByText('One file changed')).toBeTruthy()
}, 60_000)

test('dismisses an overlay from outside without changing the docking preference', async ({ selected: _selected }) => {
  const trigger = await screen.findByRole('button', { name: 'Session information' })
  fireEvent.click(trigger)
  const panel = await screen.findByRole('complementary', { name: 'Session information' })
  expect(panel.getAttribute('data-session-panel')).toBe('overlay')
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('complementary', { name: 'Session information' })).toBeNull()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
}, 60_000)

test('drags a section beside another without moving Environment and persists the shared order', async ({ selected: _selected }) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Session information' }))
  const panel = await screen.findByRole('complementary', { name: 'Session information' })
  const files = within(panel).getByRole('region', { name: 'Files' })
  const checks = within(panel).getByRole('region', { name: 'Checks' })
  const head = within(checks).getByRole('heading', { name: 'Checks' }).parentElement!
  expect(head.draggable).toBe(true)
  const transfer = { setData: () => {}, effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(head, { dataTransfer: transfer })
  const over = createEvent.dragOver(files, { dataTransfer: transfer })
  Object.defineProperty(over, 'clientY', { value: -1 })
  fireEvent(files, over)
  const drop = createEvent.drop(files, { dataTransfer: transfer })
  Object.defineProperty(drop, 'clientY', { value: -1 })
  fireEvent(files, drop)
  const titles = () => within(panel).getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)
  expect(titles().slice(0, 3)).toEqual(['Environment', 'Checks', 'Files'])
  expect(localStorage.getItem('dsh.workspace.view.v5')).toContain('checks-test')
  const environment = within(panel).getByRole('region', { name: 'Environment' })
  expect(within(environment).getByRole('heading', { name: 'Environment' }).parentElement!.draggable).toBe(false)
}, 60_000)

test('shows bound subagents and jobs with expert identity and preserves the sidebar route', async ({ selected, mock }) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Session information' }))
  const panel = within(await screen.findByRole('complementary', { name: 'Session information' }))
  const subagents = within(panel.getByRole('region', { name: 'Subagents' }))
  expect(subagents.getByText('Review child')).toBeTruthy()
  expect(subagents.getByText('Expert Reviewer')).toBeTruthy()

  const jobs = within(panel.getByRole('region', { name: 'Background jobs' }))
  expect(await jobs.findByText('Render preview')).toBeTruthy()
  expect(jobs.getByText('Expert Render operator')).toBeTruthy()
  expect(jobs.queryByText('Host background work')).toBeNull()
  expect(mock.log.streams('job/follow')).toHaveLength(0)
  fireEvent.click(jobs.getByRole('button', { name: 'Show live output of Render preview' }))
  expect(await jobs.findByText('Preview rendered')).toBeTruthy()
  fireEvent.click(jobs.getByRole('button', { name: 'Hide live output of Render preview' }))
  await waitFor(() => { expect(mock.log.streams('job/follow').at(-1)?.state).toBe('cancelled') })

  fireEvent.click(subagents.getByRole('button', { name: 'Open Review child in sidebar' }))
  await waitFor(() => { expect(selected.ctx.sidebarRight.tabsIn(SESSION).some(tab => tab.contentId.includes(String(CHILD)))).toBe(true) })
  expect(screen.getByRole('complementary', { name: 'Session information' })).toBeTruthy()

  await act(async () => { selected.ctx.uiWorkspace.openSession(OTHER) })
  const trigger = await screen.findByRole('button', { name: 'Session information' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(trigger)
  const nextPanel = within(await screen.findByRole('complementary', { name: 'Session information' }))
  expect(nextPanel.getByText('C:/other')).toBeTruthy()
  expect(await nextPanel.findByText('No subagents in this session')).toBeTruthy()
  expect(nextPanel.getByText('No background job records to display')).toBeTruthy()
  expect(nextPanel.queryByText('Review child')).toBeNull()
  expect(nextPanel.queryByText('Render preview')).toBeNull()
}, 60_000)
