// @vitest-environment jsdom
/** Sidebar browsing follows the published plan and reporting intervals. */
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HookContextOf } from '@deepseek-ai/dsh-client-ui-slots'
import { fireEvent } from '@testing-library/react'
import { expect, it } from 'vitest'
import { TimelinePanel, en, zh } from '../src/client/Panel.tsx'

it('browses the complete task hierarchy and filters saved reports by interval without model calls', async () => {
  const runtime = await SlotTestRuntime.create()
  const locale = new LocaleRuntime(runtime.ctx)
  locale.register('timeline', { en, zh })
  runtime.slots.installLocale(locale)
  const unused = (): never => { throw new Error('Timeline does not read tab controls') }
  const hookContext: HookContextOf<'sidebar.right.pane.tab'> = {
    shortcuts: [], tabId: brandString<HookContextOf<'sidebar.right.pane.tab'>['tabId']>('timeline'),
    title: false, fullscreen: false, active: true, signal: new AbortController().signal,
    actions: { bindCommands: unused, openResource: unused, openTab: unused, close: unused },
    useStore: unused, useTabNavigation: unused,
  }
  await runtime.declare({ 'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session',
    inject: { hooks: { tabInfo: () => unused } },
  } })
  runtime.slots.register({ name: 'sidebar.right.pane.tab', key: 'timeline', locale: 'timeline' }, TimelinePanel)
  const id = await runtime.sessions.add({ id: 'timeline' })
  const reference = runtime.sessions.retain(id, { source: 'mainView' })
  const task = { id: 'parent', parent: null, title: 'Parent', description: 'Full hierarchy', status: 'pending', done: [0, 1], timeShare: 1, details: 'Result details', note: 'Reason', history: [], createdAt: 0, updatedAt: 0 }
  await runtime.sessions.setProjection(id, 'timeline', { activeTreeId: 'tree', trees: [{ id: 'tree', title: 'Plan', description: 'Migration', progress: 0.5, createdAt: 0, tasks: [task, { ...task, id: 'child', parent: 'parent', title: 'Child', status: 'done' }] }], pendingReports: [], reports: [
    { id: 'r1', intervalMs: 60000, start: 0, end: 60000, turn: 1, createdAt: 60000, status: 'completed', summary: { progress: ['One-minute result'], uncertainties: [], userActions: [] } },
    { id: 'r2', intervalMs: 300000, start: 0, end: 300000, turn: 1, createdAt: 300000, status: 'completed', summary: { progress: ['Five-minute result'], uncertainties: [], userActions: [] } },
  ] })
  const view = runtime.renderSlot('sidebar.right.pane.tab', {}, { entryKey: 'timeline', session: reference, hookContext })
  expect(view.container.textContent).toContain('Parent')
  expect(view.container.textContent).toContain('Child')
  fireEvent.click(view.view.getByRole('button', { name: 'Reports' }))
  expect(view.container.textContent).toContain('One-minute result')
  expect(view.container.textContent).toContain('Five-minute result')
  fireEvent.click(view.view.getByRole('button', { name: '60000 ms' }))
  expect(view.container.textContent).toContain('One-minute result')
  expect(view.container.textContent).not.toContain('Five-minute result')
  reference.release()
  await runtime.dispose()
})
