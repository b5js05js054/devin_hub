// @vitest-environment jsdom
/** Owner actions reach the real Host through generated methods; applicant routes remain separate. */
import { randomBytes, randomUUID } from 'node:crypto'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-client-remote-connection/remote'
import { bootRemoteClient } from './remote-client-fixture.tsx'

it('creates a scannable one-use QR and cancels it through the generated Host operation', async () => {
  const h = await bootRemoteClient()
  fireEvent.click(await h.view.findByRole('button', { name: 'Create QR code' }))
  const qr = await h.view.findByRole('img', { name: 'One-time login QR code' })
  expect(qr.tagName.toLowerCase()).toBe('svg')
  expect(qr.querySelector('path')).not.toBeNull()
  expect(h.view.getByRole('timer').textContent).toContain('Expires in')
  expect(h.container.textContent).not.toContain('?login=qr#')
  fireEvent.click(h.view.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => { expect(h.view.queryByRole('img')).toBeNull() })
  await h.view.findByRole('button', { name: 'Create QR code' })
  expect(h.endpoints).toContain('/api/remoteConnection/cancel')
}, 60_000)

it('replaces the QR after another owner creates a code, then hides an expired credential', async () => {
  const h = await bootRemoteClient({ ticketLifetimeMs: 400 })
  fireEvent.click(await h.view.findByRole('button', { name: 'Create QR code' }))
  await h.view.findByRole('img', { name: 'One-time login QR code' })
  await act(async () => { await h.ctx.remote.remoteConnection.create() })
  await h.view.findByText('Another code replaced this one. Create a new code to continue.')
  expect(h.view.queryByRole('img')).toBeNull()
  fireEvent.click(h.view.getByRole('button', { name: 'Regenerate' }))
  await h.view.findByRole('img', { name: 'One-time login QR code' })
  await h.view.findByText('This code has expired. Create a new one to sign in.')
  expect(h.view.queryByRole('img')).toBeNull()
}, 60_000)

it.each([{ decision: 'Approve', status: 'completed', notice: 'Request approved' },
  { decision: 'Deny', status: 'denied', notice: 'Request denied' }])('commits $decision only for the displayed applicant and shows its actual Host result', async ({ decision, status, notice }) => {
  const h = await bootRemoteClient()
  const credential = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
  const response = await h.send('/pairing/request', JSON.stringify(credential))
  expect(response.status).toBe(200)
  const ticket: unknown = JSON.parse(response.body)
  if (typeof ticket !== 'object' || ticket === null || !('code' in ticket) || typeof ticket.code !== 'string') {
    throw new Error('Pairing response did not contain its display code')
  }
  const code = `${ticket.code.slice(0, 4)} ${ticket.code.slice(4)}`
  await h.view.findByText(code)
  fireEvent.click(h.view.getByRole('button', { name: decision }))
  await screen.findByText(notice)
  await waitFor(() => { expect(h.view.queryByText(code)).toBeNull() })
  const poll = await h.send('/pairing/status', JSON.stringify(credential))
  expect(JSON.parse(poll.body)).toEqual({ status })
  if (decision === 'Approve') expect(poll.cookie).toMatch(/^dsh-remote-/u)
  else expect(poll.cookie).toBeUndefined()
  expect(h.endpoints).toContain('/api/remoteConnection/decidePairing')
  expect(h.endpoints).not.toContain('/api/remote-connection')
}, 60_000)

it('retains the address and exposes retry when reads fail, without restoring a potentially valid QR', async () => {
  const h = await bootRemoteClient()
  fireEvent.click(await h.view.findByRole('button', { name: 'Create QR code' }))
  await h.view.findByRole('img', { name: 'One-time login QR code' })
  h.setTransport(async () => { throw new Error('The external carrier disconnected') })
  await h.view.findByText('Could not confirm this code’s status. It may still work; retry or cancel it.')
  expect(h.view.queryByRole('img')).toBeNull()
  expect(h.view.getByRole('region', { name: 'Access address' })).toBeTruthy()
  expect(h.view.getByRole('button', { name: 'Try again' })).toBeTruthy()
}, 60_000)

it('withdraws owner pairing controls on access loss and removes all contributions when unloaded', async () => {
  const h = await bootRemoteClient()
  await h.view.findByRole('region', { name: 'Pairing requests' })
  await act(async () => { h.access.replace({ type: 'baseline', owner: false, grants: [] }) })
  await waitFor(() => { expect(h.view.queryByRole('region', { name: 'Pairing requests' })).toBeNull() })
  await act(async () => { h.access.replace({ type: 'baseline', owner: true }) })
  await h.view.findByRole('region', { name: 'Pairing requests' })
  await act(async () => { await h.entry('remote-client').dispose() })
  expect(h.ctx.slots.entries('settings.section')).toHaveLength(0)
  expect(h.ctx.slots.spec('settings.remoteConnection.content')).toBeUndefined()
  expect(h.ctx.slots.entries('shell.overlay')).toHaveLength(0)
  expect(h.view.queryByRole('heading', { name: 'Remote connection' })).toBeNull()
}, 60_000)

it('uses typed Chinese copy after a locale change and keeps untrusted addresses copyable without a QR', async () => {
  const h = await bootRemoteClient({ trusted: false })
  await h.view.findByText('Allow this address in the Host’s trusted hosts before using either login method.')
  expect(h.view.queryByRole('button', { name: 'Create QR code' })).toBeNull()
  expect(h.view.getByText('http://untrusted.invalid/')).toBeTruthy()
  await act(async () => { h.ctx.locale.setLocale('zh') })
  expect(await h.view.findByRole('heading', { name: '远程连接' })).toBeTruthy()
  expect(h.view.getByRole('button', { name: '复制链接' })).toHaveProperty('disabled', false)
}, 60_000)
