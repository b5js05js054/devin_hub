/** Notification requests share the real grant lifetime, local sign-out, and bounded HTTP work. */
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { bootNotificationsHost } from './notifications-fixture.ts'

const client = { version: '0.2.2-fixture', locale: 'en-US', timezoneOffsetSeconds: 0 }
const operations = [
  { method: 'getNotifications', path: 'list', args: { client }, absent: null },
  { method: 'getNotificationContent', path: 'content', args: { id: 'notice /?中文', client }, absent: null },
  { method: 'reportNotificationEvent', path: 'events', args: { id: 'notice /?中文', event: 'displayed', client }, absent: false },
] as const

it('keeps all notification operations offline while signed out, including after a stored API key', async () => {
  const h = await bootNotificationsHost()
  await h.host.credentials.set(credentialRef('BAILAN_RELAY_API_KEY'), 'unrelated-relay-key')
  for (const operation of operations) {
    await expect(h.invoke(operation.method, operation.args)).resolves.toBe(operation.absent)
  }
  expect(h.requests).toEqual([])
}, 60_000)

it.each(operations)('cancels $method on credential replacement and never publishes or removes the new grant', async (operation) => {
  const h = await bootNotificationsHost()
  await h.grant('old-account-token')
  const held = h.holdNext(`/api/v0/users/notifications/${operation.path}`)
  const pending = h.invoke(operation.method, operation.args)
  await held.entered
  await h.grant('new-account-token')
  await expect(pending).resolves.toBe(operation.absent)
  await held.closed
  expect(h.requests).toHaveLength(1)
  expect(h.requests[0]!.headers['x-dsh-auth-token']).toBe('old-account-token')
  expect(await h.host.credentials.readRecord(h.key)).toMatchObject({ kind: 'grant', payload: { token: 'new-account-token' } })
}, 60_000)

it('signs out locally before revocation while cancelling a pending notification and preserving unrelated API keys', async () => {
  const h = await bootNotificationsHost()
  const ref = credentialRef('BAILAN_RELAY_API_KEY')
  await h.host.credentials.set(ref, 'unrelated-relay-key')
  await h.grant('signout-token')
  const held = h.holdNext('/api/v0/users/notifications/list')
  const pending = h.invoke('getNotifications', { client })
  await held.entered
  await expect(h.invoke('signOut', { client })).resolves.toMatchObject({ status: 'signed-out' })
  await expect(pending).resolves.toBeNull()
  await held.closed
  expect(await h.host.credentials.readRecord(h.key)).toBeUndefined()
  expect(await h.host.credentials.resolve(ref)).toMatchObject({ value: 'unrelated-relay-key' })
  const persisted = await readFile(h.credentialsPath, 'utf8')
  expect(persisted).not.toContain('signout-token')
  expect(persisted).toContain('unrelated-relay-key')
  await expect.poll(() => h.requests.filter(request => request.origin === 'platform'), { timeout: 10_000 }).toHaveLength(1)
  expect(h.requests.find(request => request.origin === 'platform')).toMatchObject({
    method: 'POST', url: '/auth-api/v0/users/logout', headers: { 'x-dsh-auth-token': 'signout-token' },
  })
}, 60_000)

it.each(operations)('expires only the current grant when $method receives an authenticated rejection', async (operation) => {
  const h = await bootNotificationsHost()
  await h.grant()
  const expired: string[] = []
  h.host.on('deepseek-account/session-expired', () => { expired.push('expired') })
  h.setResponse(`/api/v0/users/notifications/${operation.path}`, { code: 40003 })
  await expect(h.invoke(operation.method, operation.args)).resolves.toBe(operation.absent)
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'signed-out' })
  expect(await h.host.credentials.readRecord(h.key)).toBeUndefined()
  expect(expired).toEqual(['expired'])
  expect(h.requests).toHaveLength(1)
}, 60_000)

it('expires an HTTP 401 but retains the grant after other HTTP failures', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  h.setResponse('/api/v0/users/notifications/list', { private: 'server-body' }, 503)
  await expect(h.invoke('getNotifications', { client })).rejects.toMatchObject({ code: 'network' })
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
  h.setResponse('/api/v0/users/notifications/list', { private: 'server-body' }, 401)
  await expect(h.invoke('getNotifications', { client })).resolves.toBeNull()
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'signed-out' })
}, 60_000)

it('aborts an outstanding HTTP request when the provider unloads and withdraws the Remote invocation', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  const held = h.holdNext('/api/v0/users/notifications/content')
  const pending = h.invoke('getNotificationContent', { id: 'notice /?中文', client })
  await held.entered
  await h.entry('platform').dispose()
  await expect(pending).resolves.toBeNull()
  await held.closed
  await expect(h.invoke('getNotifications', { client })).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' })
  expect(h.requests).toHaveLength(1)
}, 60_000)

it('bounds a stalled event request without retrying or treating a timeout as credential expiry', async () => {
  const h = await bootNotificationsHost({ requestTimeoutMs: 300 })
  await h.grant()
  const held = h.holdNext('/api/v0/users/notifications/events')
  const pending = h.invoke('reportNotificationEvent', { id: 'notice /?中文', event: 'displayed', client })
  const rejected = expect(pending).rejects.toMatchObject({ code: 'no-response' })
  await held.entered
  await rejected
  await held.closed
  expect(h.requests).toHaveLength(1)
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
}, 60_000)

it('sends each caller language independently and returns refreshed content without consumption or profile traffic', async () => {
  const h = await bootNotificationsHost()
  await h.grant()
  const value = { id: 'same', created_at: '2026-12-01T12:00:00Z', display_until: null, actions: [] }
  h.setContent({ ...value, title: 'English', body: 'English body' })
  await expect(h.invoke('getNotificationContent', { id: 'same', client })).resolves.toMatchObject({ title: 'English' })
  h.setContent({ ...value, title: '中文', body: '中文正文' })
  await expect(h.invoke('getNotificationContent', { id: 'same', client: { version: '2', locale: 'zh-CN', timezoneOffsetSeconds: 28_800 } }))
    .resolves.toMatchObject({ id: 'same', title: '中文' })
  expect(h.requests.map(request => [request.origin, request.url, request.headers['x-client-locale'], request.headers['x-client-version']])).toEqual([
    ['harness', '/api/v0/users/notifications/content?id=same', 'en_US', '0.2.2-fixture'],
    ['harness', '/api/v0/users/notifications/content?id=same', 'zh_CN', '2'],
  ])
}, 60_000)
