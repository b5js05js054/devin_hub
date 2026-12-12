// @vitest-environment jsdom
/** Real Loader-visible channel settings; only Electron's isolated preload is controlled. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopUpdateChannelStatus, DshDesktopProductApi } from '../../../../apps/desktop/src/ipc.ts'
import { bootDesktopChannels } from './desktop-channel-fixture.tsx'

afterEach(() => { vi.unstubAllGlobals() })

function carrier(initial: DesktopUpdateChannelStatus) {
  let current = initial
  const status = vi.fn(async () => current)
  const select = vi.fn<DshDesktopProductApi['updates']['channels']['select']>(async (channel) => {
    current = { kind: 'ready', channel, unlocked: false, configVersion: '1', revision: 2 }
    return 'applied'
  })
  vi.stubGlobal('dshDesktop', { protocolVersion: 1, updates: { channels: { status, select },
    status: async () => ({ phase: 'idle' }), open: async () => {}, subscribe: () => () => {} } })
  return { status, select, update(next: DesktopUpdateChannelStatus) { current = next } }
}

it('boots the actual General settings without a Desktop channel control in Web', async () => {
  const { ctx, view } = await bootDesktopChannels()
  expect(view.getByRole('switch', { name: 'Show coding view' })).toBeTruthy()
  expect(ctx.configForms.developerTools.enabled.getSnapshot()).toBe(false)
  expect(view.queryByRole('group', { name: 'Update channel' })).toBeNull()
}, 60_000)

it('offers only public eligible channels and shows the selection after the shell applies it', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 })
  const { view } = await bootDesktopChannels()
  const row = await view.findByRole('group', { name: 'Update channel' })
  const selector = view.getByRole('button', { name: 'Update channel' })
  expect(selector.textContent).toContain('Stable')
  fireEvent.click(selector)
  expect(await screen.findByRole('menuitem', { name: 'Stable' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'Development' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Nightly' })).toBeNull()
  expect(view.queryByRole('button', { name: /unlock|enable nightly/i })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Development' }))
  await waitFor(() => { expect(selector.textContent).toContain('Development') })
  expect(bridge.select.mock.calls).toEqual([['develop']])
  expect(bridge.status.mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(row.textContent).not.toContain('nightly')
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Update channel changed')
}, 60_000)

it('shows loading without a guessed channel and keeps the last confirmed label while a selection settles', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 })
  const read = Promise.withResolvers<DesktopUpdateChannelStatus>()
  bridge.status.mockImplementationOnce(() => read.promise)
  const { view } = await bootDesktopChannels()
  const selector = view.getByRole('button', { name: 'Update channel' }) as HTMLButtonElement
  expect(selector.disabled).toBe(true)
  expect(selector.getAttribute('aria-busy')).toBe('true')
  expect(selector.textContent).toBe('Loading update channel…')
  fireEvent.click(selector)
  expect(screen.queryByRole('menu')).toBeNull()
  await act(async () => { read.resolve({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 }) })
  const selection = Promise.withResolvers<'applied' | 'unchanged' | 'cancelled'>()
  bridge.select.mockImplementationOnce(() => selection.promise)
  fireEvent.click(selector)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Development' }))
  expect(selector.disabled).toBe(true)
  expect(selector.textContent).toContain('Stable')
  fireEvent.click(selector)
  expect(bridge.select.mock.calls).toEqual([['develop']])
  bridge.update({ kind: 'ready', channel: 'develop', unlocked: false, configVersion: '1', revision: 2 })
  await act(async () => { selection.resolve('applied') })
  await waitFor(() => { expect(selector.disabled).toBe(false) })
  expect(selector.textContent).toContain('Development')
}, 60_000)

it('shows already-unlocked Nightly, keeps native cancellation distinct, and localizes the result after Settings closes', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: true, configVersion: '1', revision: 1 })
  const selection = Promise.withResolvers<'applied' | 'unchanged' | 'cancelled'>()
  bridge.select.mockImplementationOnce(() => selection.promise)
  const { ctx, view } = await bootDesktopChannels()
  const selector = view.getByRole('button', { name: 'Update channel' })
  fireEvent.click(selector)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Nightly' }))
  expect(selector.textContent).toContain('Stable')
  fireEvent.click(view.getByRole('button', { name: 'Toggle settings' }))
  expect(view.queryByRole('group', { name: 'Update channel' })).toBeNull()
  await act(async () => { selection.resolve('cancelled') })
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Update channel change cancelled')
  expect(bridge.select.mock.calls).toEqual([['nightly']])
  expect(bridge.status.mock.calls.length).toBeGreaterThanOrEqual(2)
  await act(async () => { ctx.locale.setLocale('zh') })
  expect(screen.getByRole('alert').textContent).toBe('已取消更改更新渠道')
  fireEvent.click(view.getByRole('button', { name: 'Toggle settings' }))
  expect(view.getByRole('button', { name: '更新渠道' }).textContent).toContain('稳定版')
  expect(view.queryByRole('button', { name: /unlock|enable nightly|解锁/i })).toBeNull()
}, 60_000)

it.each([
  ['settings', 'Update settings could not be read. Retry to read the current channel.'],
  ['cleanup', 'Previous update files could not be cleaned up. Retry to check the current channel.'],
] as const)('shows the %s category and retries status without submitting a channel', async (reason, message) => {
  const bridge = carrier({ kind: 'error', reason, revision: 1 })
  const { view } = await bootDesktopChannels()
  const row = await view.findByRole('group', { name: 'Update channel' })
  expect(await within(row).findByRole('alert')).toHaveProperty('textContent', message)
  const selector = within(row).getByRole('button', { name: 'Update channel' }) as HTMLButtonElement
  expect(selector.disabled).toBe(true)
  bridge.update({ kind: 'ready', channel: 'develop', unlocked: false, configVersion: '1', revision: 2 })
  fireEvent.click(within(row).getByRole('button', { name: 'Retry reading update channel' }))
  await waitFor(() => { expect(selector.disabled).toBe(false) })
  expect(selector.textContent).toContain('Development')
  expect(within(row).queryByRole('alert')).toBeNull()
  expect(bridge.select).not.toHaveBeenCalled()
}, 60_000)

it('contains rejected status diagnostics and recovers only through an explicit read retry', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 })
  bridge.status.mockRejectedValueOnce(new Error('secret/raw-diagnostic'))
  const { view } = await bootDesktopChannels()
  const row = await view.findByRole('group', { name: 'Update channel' })
  expect(await within(row).findByRole('alert')).toHaveProperty('textContent', 'Could not read the update channel. Retry to read it again.')
  expect(row.textContent).not.toContain('secret/raw-diagnostic')
  fireEvent.click(within(row).getByRole('button', { name: 'Retry reading update channel' }))
  await waitFor(() => { expect(within(row).getByRole<HTMLButtonElement>('button', { name: 'Update channel' }).disabled).toBe(false) })
  expect(bridge.select).not.toHaveBeenCalled()
}, 60_000)

it('reports an uncertain write without claiming rollback and then shows the re-read committed channel', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 })
  bridge.select.mockImplementationOnce(async () => {
    bridge.update({ kind: 'ready', channel: 'develop', unlocked: false, configVersion: '1', revision: 2 })
    throw new Error('private update path')
  })
  const { view } = await bootDesktopChannels()
  const selector = view.getByRole('button', { name: 'Update channel' })
  fireEvent.click(selector)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Development' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent',
    'Could not confirm whether the update channel was saved. Read the current channel again.')
  await waitFor(() => { expect(selector.textContent).toContain('Development') })
  expect(screen.queryByText('Update channel changed')).toBeNull()
  expect(document.body.textContent).not.toContain('private update path')
  expect(bridge.status.mock.calls.length).toBeGreaterThanOrEqual(2)
}, 60_000)

it('does not announce a write after its Loader owner unloads and starts a fresh read when loaded again', async () => {
  const bridge = carrier({ kind: 'ready', channel: 'stable', unlocked: false, configVersion: '1', revision: 1 })
  const selection = Promise.withResolvers<'applied' | 'unchanged' | 'cancelled'>()
  bridge.select.mockImplementationOnce(() => selection.promise)
  const { ctx, view, entry } = await bootDesktopChannels()
  fireEvent.click(view.getByRole('button', { name: 'Update channel' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Development' }))
  const owner = entry.fiber
  await act(async () => { await entry.update({ disabled: true }); await owner?.dispose() })
  expect(view.queryByRole('group', { name: 'Update channel' })).toBeNull()
  await act(async () => { selection.resolve('applied') })
  expect(screen.queryByRole('alert')).toBeNull()
  bridge.update({ kind: 'ready', channel: 'develop', unlocked: false, configVersion: '1', revision: 2 })
  await act(async () => { await entry.update({ disabled: false }); await ctx.loader.await() })
  await waitFor(() => { expect(view.getByRole('button', { name: 'Update channel' }).textContent).toContain('Development') })
}, 60_000)
