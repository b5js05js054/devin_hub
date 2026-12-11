// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PluginSessionCapabilities } from '@deepseek-ai/dsh-plugin-manager/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { SessionCapabilities } from '../src/client/SessionCapabilities.tsx'
import type { PluginManagerPageProps } from '../src/client/PluginManagerPage.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)
const first = SessionId('alpha / 中文')
const second = SessionId('beta-session')
const sessions: SessionListState = {
  ids: [first, second], phase: 'ready', projectionsBySession: {},
  byId: Object.fromEntries([first, second].map(id => [id, { id, displayTitle: 'Same title', running: false, retainedBy: {}, blank: false, updatedAt: 0 }])),
}
const alpha: PluginSessionCapabilities = {
  sessionId: first, live: true, preset: { status: 'selected', id: 'alpha-preset' }, mode: 'native',
  direct: ['read'], nested: [], visible: ['read'], discoverable: ['search'], restricted: ['write'],
  runtimeDependencies: { ptcRuntime: 'not-required' },
}

it('chooses an exact Session, clears prior names while reading, and rechecks unavailable and PTC outcomes in both languages', () => {
  let dict = en
  let state = 'live'
  const addresses: string[] = []
  const props = {
    useSessions: <T,>(select: (state: SessionListState) => T): T => select(sessions),
    useResource: ((address: string) => {
      addresses.push(address)
      if (state === 'loading') return { status: 'loading', value: undefined, failure: undefined }
      if (state === 'failed') return { status: 'failed', value: alpha, failure: { code: 'plugin-manager/capabilities-unavailable', message: 'stopped' } }
      return { status: 'live', value: address.includes('beta-session') ? { ...alpha, sessionId: second, preset: { status: 'none' }, mode: 'ptc', direct: [], nested: [], visible: ['nested'], runtimeDependencies: { ptcRuntime: 'missing' } } : alpha, failure: undefined }
    }) as PluginManagerPageProps['useResource'],
    t: ((key: keyof typeof en) => dict[key]) as PluginManagerPageProps['t'],
  }
  const view = render(<SessionCapabilities {...props} />)
  expect(screen.getByText('Choose a Session to inspect its tools')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Choose Session' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Same title · alpha / 中文' }))
  expect(addresses.at(-1)).toBe('dsh-resource://session-capabilities/alpha%20%2F%20%E4%B8%AD%E6%96%87?read=0')
  expect(screen.getByText('alpha-preset')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Direct calls' })).getByText('read')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Deferred tools' })).getByText('search')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Filtered by preset restrictions' })).getByText('write')).toBeTruthy()
  state = 'loading'
  fireEvent.click(screen.getByRole('button', { name: 'Check capabilities again' }))
  expect(screen.queryByText('alpha-preset')).toBeNull()
  expect(screen.queryByText('write')).toBeNull()
  state = 'failed'
  view.rerender(<SessionCapabilities {...props} />)
  expect(screen.getByRole('alert').textContent).toBe('Session capabilities unavailable. Select a live Session or check again.')
  expect(screen.queryByText('read')).toBeNull()
  state = 'live'
  fireEvent.click(screen.getByRole('button', { name: 'Same title · alpha / 中文' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Same title · beta-session' }))
  expect(screen.getByText('PTC runtime missing')).toBeTruthy()
  expect(screen.getByText('No preset selected')).toBeTruthy()
  expect(within(screen.getByRole('region', { name: 'Calls inside run_code' })).queryByText('nested')).toBeNull()
  dict = zh
  view.rerender(<SessionCapabilities {...props} />)
  expect(screen.getByRole('heading', { name: '会话工具能力' })).toBeTruthy()
  expect(screen.getByText('缺少 PTC 运行时')).toBeTruthy()
  expect(screen.getByText('未选择预设')).toBeTruthy()
})
