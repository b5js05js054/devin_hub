// @vitest-environment jsdom
/** The UI must consume the real Host reader, not just export a method or activate a fiber. */
import { expect, it } from 'vitest'
import { act, fireEvent, waitFor, within } from '@testing-library/react'
import type { ShareId } from '../src/types.ts'
import { actor, bootViewer } from './viewer-fixture.client.tsx'

it('loads the current renderer, resources, locale and LiveShare data service before assertions', async () => {
  const { ctx, view, entry } = await bootViewer()
  expect(view.getByRole('main', { name: 'LiveShare fixture' })).toBeTruthy()
  expect(ctx.get('resources')).toBeDefined()
  expect(ctx.get('liveshareClient')).toBeDefined()
  expect(ctx.locale.getSnapshot().active).toBe('en')
  expect(entry?.fiber).toBeDefined()
}, 60_000)

it('offers an owner Share action with three independent grants and revokes through the actual Gateway', async () => {
  const { view, host, source, endpoints } = await bootViewer()
  fireEvent.click(view.getByRole('button', { name: 'Share session' }))
  const dialog = within(document.body).getByRole('dialog', { name: 'Share session' })
  const controls = within(dialog)
  fireEvent.change(controls.getByLabelText('Identity provider'), { target: { value: actor.providerId } })
  fireEvent.change(controls.getByLabelText('Tenant'), { target: { value: actor.tenantId } })
  fireEvent.change(controls.getByLabelText('Person'), { target: { value: actor.subjectId } })
  const read = controls.getByRole('checkbox', { name: 'Read conversation' }) as HTMLInputElement
  const write = controls.getByRole('checkbox', { name: 'Send and cancel messages' }) as HTMLInputElement
  const fork = controls.getByRole('checkbox', { name: 'Create own fork' }) as HTMLInputElement
  expect([read.checked, write.checked, fork.checked]).toEqual([true, false, false])
  fireEvent.click(read)
  fireEvent.click(fork)
  expect([read.checked, write.checked, fork.checked]).toEqual([false, false, true])
  expect(controls.getByText('All viewer tools are denied.')).toBeTruthy()
  fireEvent.click(controls.getByRole('button', { name: 'Grant access' }))
  expect(await controls.findByText('Access granted.')).toBeTruthy()
  expect(endpoints).toContain('/api/liveshareShares/create')
  expect(endpoints).toContain('/api/liveshareShares/grant')
  const id = controls.getByLabelText('Share ID').textContent
  if (id === null) throw new Error('The owner did not receive its created share identity')
  const reader = host.liveshareShares.connect(id as ShareId, actor)
  const answer: unknown = JSON.parse(await reader.exchange(JSON.stringify({ type: 'share-rpc', id: 1, actor,
    body: { op: 'call', endpoint: 'session/projections', args: { request: { sessionId: source.agent.id } } } })))
  expect(answer).toMatchObject({ status: 403 })
  fireEvent.click(controls.getByRole('button', { name: 'Stop sharing' }))
  expect(await controls.findByText('Sharing stopped.')).toBeTruthy()
  expect(reader.peer.signal.aborted).toBe(true)
  expect(endpoints).toContain('/api/liveshareShares/revoke')
}, 60_000)

it('assembles a viewer transcript from the authenticated Host reader without a parallel Session cache', async () => {
  const { view, ctx, target } = await bootViewer({ viewer: true })
  expect(ctx.get('liveshareClient')).toBeDefined()
  expect(target.transport.closed.aborted).toBe(false)
  expect(await view.findByText('Fixture shared question')).toBeTruthy()
  expect(await view.findByText('Local loopback answer')).toBeTruthy()
  expect(view.queryByRole('button', { name: 'Share session' })).toBeNull()
  expect(ctx.get('sessions')).toBeUndefined()
}, 60_000)

it('erases the assembled transcript on revocation and never silently rejoins the reader', async () => {
  const { view, shares, share } = await bootViewer({ viewer: true })
  expect(await view.findByText('Fixture shared question')).toBeTruthy()
  await act(async () => { await shares.revoke({ shareId: share.shareId, actor }) })
  await waitFor(() => { expect(view.queryByText('Fixture shared question')).toBeNull() })
  expect(await view.findByText('Connection closed. Ask the owner for a new grant.')).toBeTruthy()
  await act(async () => { await shares.grant({ shareId: share.shareId, actor, permissions: { read: true, write: false, fork: false } }) })
  expect(view.queryByText('Fixture shared question')).toBeNull()
}, 60_000)

it('adds no UI, resource or connection when the optional Client row is disabled', async () => {
  const { ctx, view, endpoints } = await bootViewer({ viewer: true, disabled: true })
  expect(ctx.get('liveshareClient')).toBeUndefined()
  expect(view.queryByRole('button', { name: 'Share session' })).toBeNull()
  expect(view.queryByText('Fixture shared question')).toBeNull()
  expect(ctx.slots.entries('main')).toHaveLength(0)
  expect(endpoints).toHaveLength(0)
}, 60_000)
