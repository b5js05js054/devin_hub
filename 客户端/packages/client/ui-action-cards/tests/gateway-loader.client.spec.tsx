/** The production Tail owns card controls and invokes only the real generated Gateway/Connection path. */
import { act, cleanup, fireEvent } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { readProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { gatewayClient } from './gateway-client-fixture.tsx'

afterEach(cleanup)
it('renders its logged offer through the real Client entry and enables it over Connection only after a click', async () => {
  const fixture = await gatewayClient()
  expect(fixture.view.getByRole('main')).toBeTruthy()
  expect(readProfileManifest('test', fixture.dir).dsh?.profile?.bundles).toEqual([])
  expect(fixture.requests.filter(url => url.endsWith('/actionCards/act'))).toHaveLength(0)
  const enable = await fixture.view.findByRole('button', { name: 'Enable plugin' })
  expect(fixture.view.getByRole('heading', { name: 'Optional search' })).toBeTruthy()
  fireEvent.click(enable)
  expect(await fixture.view.findByRole('status')).toHaveProperty('textContent', 'Enabled after restart')
  expect(readProfileManifest('test', fixture.dir).dsh?.profile?.bundles).toContain(fixture.name)
  expect(fixture.requests.filter(url => url.endsWith('/actionCards/act'))).toHaveLength(1)
  await act(async () => { await fixture.entry().fiber?.dispose() })
  expect(fixture.view.queryByRole('region', { name: 'Optional search' })).toBeNull()
  expect(fixture.ctx.slots.entries('action.cards.body')).toHaveLength(0)
  expect(fixture.requests.filter(url => url.endsWith('/actionCards/act'))).toHaveLength(1)
})
