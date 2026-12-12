// @vitest-environment jsdom
/** Optional settings entry through real Host and Client Loaders, generated codecs, and Gateway. */
import { expect, it } from 'vitest'
import { bootRemoteClient } from './remote-client-fixture.tsx'

it('activates the optional Client row with the current renderer, typed locale, and resources before UI assertions', async () => {
  const { ctx, host, view } = await bootRemoteClient()
  expect(view.getByRole('main', { name: 'Settings fixture' })).toBeTruthy()
  expect(ctx.get('resources')).toBeDefined()
  expect(ctx.locale.getSnapshot().active).toBe('en')
  expect(host.statusDescriptorMode).toBe('strict')
  expect([...ctx.loader.entries()].find(entry => entry.options.id === 'remote-client')?.fiber).toBeDefined()
}, 60_000)

it('offers a Remote connection settings panel with an access address and QR login action', async () => {
  const { view, endpoints } = await bootRemoteClient()
  expect(await view.findByRole('heading', { name: 'Remote connection' })).toBeTruthy()
  expect(view.getByRole('region', { name: 'Access address' })).toBeTruthy()
  expect(await view.findByRole('button', { name: 'Create QR code' })).toBeTruthy()
  expect(endpoints).toContain('/api/remoteConnection/status')
  expect(endpoints).not.toContain('/api/remote-connection')
}, 60_000)
