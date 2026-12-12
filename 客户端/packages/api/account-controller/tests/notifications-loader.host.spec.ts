/** The production account source reaches its own Harness API through real Remote dispatch. */
import { expect, it } from 'vitest'
import { bootNotificationsHost } from './notifications-fixture.ts'

const client = { version: '0.2.2-fixture', locale: 'zh-TW', timezoneOffsetSeconds: -18_000 }

it('boots the real account services without polling, then returns server content and reports an explicit interaction', async () => {
  const h = await bootNotificationsHost()
  h.entry('platform')
  h.entry('account')
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'signed-out' })
  expect(h.requests).toEqual([])
  await h.grant()
  await expect(h.invoke('getState')).resolves.toMatchObject({ status: 'credential-stored' })
  expect(h.requests).toEqual([])
  await expect(h.invoke('getNotifications', { client })).resolves.toEqual({ nextPollAfterSeconds: 37, notifications: [{
    id: 'notice /?中文', createdAt: '2026-12-01T12:00:00Z', displayUntil: null,
    title: 'Account news', body: 'Server-authored plain text',
    actions: [{ label: 'Account', style: 'primary', target: { type: 'app_route', name: 'account' } },
      { label: 'Dismiss', style: 'secondary', target: { type: 'dismiss' } }],
    data: { campaign: 'harness', nested: [1, null, true] },
  }] })
  const content = await h.invoke('getNotificationContent', { id: 'notice /?中文', client })
  expect(content).toMatchObject({ id: 'notice /?中文', title: 'Account news', displayUntil: null })
  expect(h.requests).toHaveLength(2)
  await expect(h.invoke('reportNotificationEvent', { id: 'notice /?中文', event: 'cta_clicked', client })).resolves.toBe(true)
  expect(h.requests.map(request => [request.origin, request.method, request.url, request.body])).toEqual([
    ['harness', 'GET', '/api/v0/users/notifications/list', ''],
    ['harness', 'GET', '/api/v0/users/notifications/content?id=notice%20%2F%3F%E4%B8%AD%E6%96%87', ''],
    ['harness', 'POST', '/api/v0/users/notifications/events', '{"notification_id":"notice /?中文","type":"cta_clicked"}'],
  ])
  for (const request of h.requests) {
    expect(request.headers).toMatchObject({ 'x-dsh-auth-token': 'fixture-notification-grant',
      'x-client-bundle-id': '', 'x-client-platform': 'web', 'x-client-version': '0.2.2-fixture',
      'x-client-locale': 'zh_CN', 'x-client-timezone-offset': '-18000', 'x-deployment': 'fixture',
      cookie: 'base=one; shared=account; detail=two' })
    expect(request.headers.authorization).toBeUndefined()
  }
  expect(h.requests[2]!.headers['content-type']).toBe('application/json')
  expect(JSON.stringify(content)).not.toContain('fixture-notification-grant')
}, 60_000)
