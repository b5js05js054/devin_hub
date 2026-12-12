/// <reference types="node" />
/** Real Gateway denial and resource selection; never fabricate a provider or an Agent lookup. */
import { readFile } from 'node:fs/promises'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { RemoteAccessBinding, RemoteAccessCondition, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access'
import { expect, it } from 'vitest'
import { forgeFixture } from './forge-fixture.tsx'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** A principal with test-owned grants, never the local owner. */
    'forge-panel-guest': { readonly kind: 'forge-panel-guest' }
  }
}

it('denies guests before CLI access and never activates a missing Session', async () => {
  const f = await forgeFixture()
  await expect.poll(() => f.client.remote.$host.home).toBe(f.root)
  await f.addFeature(f.host, '../src/index.ts', 'forge-panel-host')
  const call = (peer: typeof f.peer, sessionId = f.agent.id) => f.host.typertGateway.invoke({
    peer, namespace: 'forgePanel', method: 'read', args: { sessionId, url: 'https://github.com/o/r/pull/7' },
  })
  const guest = f.host.connection.createPeer({ principal: { kind: 'forge-panel-guest' } })
  expect(await readFile(f.calls, 'utf8')).toBe('')
  await expect(call(guest)).rejects.toMatchObject({ code: 'remote-access/denied' })
  expect(await readFile(f.calls, 'utf8')).toBe('')

  const role: RemoteAccessRole<'session'> = { name: 'forge-test-read', resource: 'session', actions: ['forgePanel/read'] }
  let bindings: RemoteAccessBinding[] = [{ role, resource: { kind: 'session', id: SessionId('another-session') } }]
  let selected = ''
  f.hostAccess.registerPolicy('forge-panel-guest', { bindings: () => bindings })
  await expect(call(guest)).rejects.toMatchObject({ code: 'remote-access/denied' })
  expect(await readFile(f.calls, 'utf8')).toBe('')
  const refuseRead: RemoteAccessCondition<'session'> = (request) => {
    selected = request.resource.id
    return { kind: 'deny', reason: 'read-not-granted' }
  }
  bindings = [{ role, resource: { kind: 'session', id: f.agent.id }, condition: refuseRead }]
  await expect(call(guest)).rejects.toMatchObject({ code: 'remote-access/denied', details: { reason: 'read-not-granted' } })
  expect(selected).toBe(f.agent.id)
  expect(await readFile(f.calls, 'utf8')).toBe('')
  bindings = [{ role, resource: { kind: 'session', id: f.agent.id } }]
  await expect(call(guest)).rejects.toMatchObject({ code: 'forgePanel/owner-required' })
  expect(await readFile(f.calls, 'utf8')).toBe('')

  const absent = SessionId('never-activated-for-review')
  expect(f.host.agents.get(absent)).toBeUndefined()
  expect(f.hostSessions.get(absent)).toBeUndefined()
  await expect(call(f.peer, absent)).rejects.toMatchObject({ code: 'forgePanel/session-unavailable', details: { sessionId: absent } })
  expect(f.host.agents.get(absent)).toBeUndefined()
  expect(f.hostSessions.get(absent)).toBeUndefined()
  expect(await readFile(f.calls, 'utf8')).toBe('')
  await expect(call(f.peer)).resolves.toMatchObject({ title: 'PR fixture' })
  expect((await readFile(f.calls, 'utf8')).trim().split('\n')).toHaveLength(5)
}, 60_000)
