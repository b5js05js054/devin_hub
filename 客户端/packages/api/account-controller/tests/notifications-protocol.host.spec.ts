/** Untrusted notification responses are validated by the production account query path. */
import { expect, it, vi } from 'vitest'
import { bootNotificationsHost } from './notifications-fixture.ts'

const client = { version: '0.2.2-fixture', locale: 'en-US', timezoneOffsetSeconds: 0 }
const path = '/api/v0/users/notifications/'
const valid = { id: 'first', created_at: '2026-12-01T12:00:00+08:00', display_until: null,
  title: 'Visible title', body: 'Visible body', actions: [], data: null }

it('skips unsupported entries without dropping valid neighbors or changing server order', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    h.setList({ next_poll_after: 0.5, notifications: [valid,
      { ...valid, id: 'unsupported', actions: [{ label: 'Open', style: 'primary', target: { type: 'external', url: 'https://example.invalid/' } }] },
      { ...valid, id: 'invalid-date', created_at: 'yesterday' },
      { ...valid, id: 'missing-actions', actions: null },
      { ...valid, id: 'last', display_until: '2027-01-01T00:00:00Z', data: { retained: [false, 1] } },
    ] })
    await expect(h.invoke('getNotifications', { client })).resolves.toMatchObject({ nextPollAfterSeconds: 0.5, notifications: [
      { id: 'first', createdAt: '2026-12-01T12:00:00+08:00', displayUntil: null, data: null },
      { id: 'last', displayUntil: '2027-01-01T00:00:00Z', data: { retained: [false, 1] } },
    ] })
    expect(log.mock.calls).toHaveLength(3)
    expect(JSON.stringify(log.mock.calls)).not.toContain('Visible body')
    expect(JSON.stringify(log.mock.calls)).not.toContain('fixture-notification-grant')
  } finally { log.mockRestore() }
}, 60_000)

it.each([0, -1, 2_147_483.648, '37', null])('rejects invalid poll delay %j without deleting the stored grant', async (next_poll_after) => {
  const h = await bootNotificationsHost()
  await h.grant()
  h.setList({ next_poll_after, notifications: [] })
  await expect(h.invoke('getNotifications', { client })).rejects.toMatchObject({ code: 'protocol' })
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
}, 60_000)

it('refuses malformed list envelopes and content for a different notification, leaving the grant intact', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  h.setList({ next_poll_after: 37, notifications: {} })
  await expect(h.invoke('getNotifications', { client })).rejects.toMatchObject({ code: 'protocol' })
  h.setContent({ ...valid, id: 'another-account-notice' })
  await expect(h.invoke('getNotificationContent', { id: 'requested', client })).rejects.toMatchObject({ code: 'protocol' })
  h.setContent({ ...valid, id: 'requested', display_until: 'not-a-date' })
  await expect(h.invoke('getNotificationContent', { id: 'requested', client })).rejects.toMatchObject({ code: 'protocol' })
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
  expect(h.requests.every(request => request.origin === 'harness')).toBe(true)
}, 60_000)

it('does not retry an invalid event acknowledgement or infer consumption from false', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  h.setEvent({ acked: 'true', token: 'response-secret' })
  await expect(h.invoke('reportNotificationEvent', { id: 'first', event: 'displayed', client })).rejects.toMatchObject({ code: 'protocol' })
  expect(h.requests).toHaveLength(1)
  h.setEvent({ acked: false })
  await expect(h.invoke('reportNotificationEvent', { id: 'first', event: 'dismissed', client })).resolves.toBe(true)
  expect(h.requests.map((request) => { const value: unknown = JSON.parse(request.body); return value })).toEqual([
    { notification_id: 'first', type: 'displayed' }, { notification_id: 'first', type: 'dismissed' },
  ])
  expect(h.requests.every(request => request.url === `${path}events`)).toBe(true)
}, 60_000)

it('bounds complete response bytes and logs no server content, header secrets, or notification query IDs', async () => {
  const h = await bootNotificationsHost()
  await h.grant('host-secret-token')
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    h.setContent({ ...valid, id: 'secret-id', body: '敏'.repeat(24_000), token: 'response-secret' })
    await expect(h.invoke('getNotificationContent', { id: 'secret-id', client })).rejects.toMatchObject({ code: 'protocol' })
    const diagnostics = JSON.stringify(log.mock.calls)
    expect(diagnostics).toContain('body-limit')
    for (const secret of ['host-secret-token', 'response-secret', 'secret-id', 'shared=account', '敏']) expect(diagnostics).not.toContain(secret)
    await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
  } finally { log.mockRestore() }
}, 60_000)
