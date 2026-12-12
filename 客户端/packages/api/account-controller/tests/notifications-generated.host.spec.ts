/** Generated account codecs and real owner access checks precede notification HTTP work. */
import { expect, it } from 'vitest'
import { bootNotificationsHost } from './notifications-fixture.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Non-owner notification caller with no account grant policy. */
    'notification-test-guest': { readonly kind: 'notification-test-guest' }
  }
}

const client = { version: '0.2.2-fixture', locale: 'en-US', timezoneOffsetSeconds: 0 }

async function fixture() {
  const h = await bootNotificationsHost()
  // Generated output is owned by the central Typert build, never a handwritten test descriptor.
  const { TYPERT } = await import('@deepseek-ai/dsh-api-account-controller/typert')
  const contribution = h.host.plugin({ inject: ['typert'], apply(ctx) { ctx.typert.register(TYPERT) } })
  await contribution
  return { ...h, contribution }
}

it('uses the real generated definitions for all three notification operations and returns only public data', async () => {
  const h = await fixture()
  await h.grant()
  await expect(h.invoke('getNotifications', { client })).resolves.toMatchObject({ nextPollAfterSeconds: 37,
    notifications: [{ id: 'notice /?中文', actions: [{ target: { type: 'app_route', name: 'account' } }, { target: { type: 'dismiss' } }],
      data: { campaign: 'harness', nested: [1, null, true] } }] })
  await expect(h.invoke('getNotificationContent', { id: 'notice /?中文', client })).resolves.toMatchObject({ id: 'notice /?中文' })
  await expect(h.invoke('reportNotificationEvent', { id: 'notice /?中文', event: 'displayed', client })).resolves.toBe(true)
  expect(h.requests).toHaveLength(3)
  await h.contribution.dispose()
  await expect(h.invoke('getNotifications', { client })).rejects.toMatchObject({ code: 'gateway/definition-unavailable' })
  expect(h.requests).toHaveLength(3)
}, 60_000)

it('rejects malformed metadata, identities, and event types before HTTP dispatch', async () => {
  const h = await fixture()
  await h.grant()
  const invalid = [
    { method: 'getNotifications', args: {} },
    { method: 'getNotifications', args: { client: { version: 'v', locale: 'en-US' } } },
    { method: 'getNotifications', args: { client: { ...client, timezoneOffsetSeconds: '0' } } },
    { method: 'getNotificationContent', args: { id: 42, client } },
    { method: 'reportNotificationEvent', args: { id: 'first', event: 'clicked', client } },
    { method: 'reportNotificationEvent', args: { id: 'first', event: 'displayed', client, principal: { kind: 'owner' } } },
  ]
  const code: unknown = expect.stringMatching(new RegExp('^gateway/(arguments|input)-invalid$'))
  for (const request of invalid) {
    await expect(h.invoke(request.method, request.args)).rejects.toMatchObject({ code })
  }
  expect(h.requests).toEqual([])
}, 60_000)

it('strips extra metadata on RPC without changing authentication and rejects it in generated strict input', async () => {
  const h = await fixture()
  await h.grant('host-owned-token')
  const { TYPERT_REMOTE } = await import('@deepseek-ai/dsh-api-account-controller/remote')
  const input = { client: { ...client, token: 'argument-secret', authorization: 'argument-authorization' } }
  expect(() => TYPERT_REMOTE.methods['account/getNotifications'].input({ strict: true }).create().parse(input)).toThrow()
  await expect(h.invoke('getNotifications', input)).resolves.toMatchObject({ nextPollAfterSeconds: 37 })
  expect(h.requests).toHaveLength(1)
  expect(h.requests[0]!.headers['x-dsh-auth-token']).toBe('host-owned-token')
  expect(h.requests[0]!.headers.authorization).toBeUndefined()
  expect(JSON.stringify(h.requests)).not.toContain('argument-secret')
  expect(JSON.stringify(h.requests)).not.toContain('argument-authorization')
}, 60_000)

it('refuses each notification operation to non-owners and disposed owner peers without reaching either origin', async () => {
  const h = await fixture()
  await h.grant()
  const guest = h.host.connection.createPeer({ principal: { kind: 'notification-test-guest' } })
  const operations = [
    { method: 'getNotifications', args: { client } },
    { method: 'getNotificationContent', args: { id: 'notice /?中文', client } },
    { method: 'reportNotificationEvent', args: { id: 'notice /?中文', event: 'dismissed', client } },
  ]
  for (const operation of operations) {
    await expect(h.host.typertGateway.invoke({ namespace: 'account', ...operation, peer: guest }))
      .rejects.toMatchObject({ code: 'remote-access/denied' })
  }
  await h.ownerPeer.dispose()
  for (const operation of operations) {
    await expect(h.invoke(operation.method, operation.args)).rejects.toMatchObject({ code: 'gateway/peer-disposed' })
  }
  expect(h.requests).toEqual([])
}, 60_000)
