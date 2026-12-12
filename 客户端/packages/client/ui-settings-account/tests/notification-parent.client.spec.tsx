// @vitest-environment jsdom
/** The shipping account parent declares notification UI and routes its action to the account section. */
import { act, cleanup, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { notificationParent } from './notification-parent-fixture.tsx'

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('renders real account notifications inside the production AccountMenu and removes the child declaration with its parent', async () => {
  vi.stubEnv('DSH_CLIENT_VERSION', '0.0.0-test')
  const fixture = await notificationParent()
  expect(await fixture.view.findByRole('button', { name: 'Account menu' })).toBeTruthy()
  await act(async () => { await fixture.grant() })
  expect(await fixture.view.findByRole('button', { name: 'Account menu' })).toBeTruthy()
  expect(await fixture.view.findByRole('heading', { name: 'Account news' })).toBeTruthy()
  fireEvent.click(fixture.view.getByRole('button', { name: 'Account' }))
  expect(fixture.opened).toEqual(['account'])
  expect(fixture.view.getByRole('heading', { name: 'Account news' })).toBeTruthy()
  await act(async () => { await fixture.accountEntry().dispose() })
  expect(fixture.ctx.slots.entries('settings.launcher.notifications')).toHaveLength(0)
  expect(fixture.view.queryByRole('heading', { name: 'Account news' })).toBeNull()
})
