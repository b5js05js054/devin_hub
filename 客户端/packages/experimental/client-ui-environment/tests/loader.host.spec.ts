/** Host consumer behavior through real Loader, Gateway, selection projection and JSONL persistence. */
import { join } from 'node:path'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import type { RemoteAccessBinding, RemoteAccessCondition } from '@deepseek-ai/dsh-api-remote-access'
import { expect, it } from 'vitest'
import { composition } from './fixtures/composition.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    /** Guest granted this feature's methods to verify its own owner-only guard. */
    'environment-ui-guest': { readonly kind: 'environment-ui-guest' }
  }
}

it('keeps selection optional when its Loader row is disabled', async () => {
  const { ctx, root, agent, call } = await composition(false)
  expect(ctx.environments.list().map(host => host.id)).toEqual(['local', 'checkout'])
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual({ host: 'local', cwd: root })
  expect(ctx.get('environmentOption')).toBeUndefined()
  await expect(call('list')).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' })
})

it('exposes current and registered hosts without opening providers, then commits only an explicit canonical selection', async () => {
  const { ctx, root, checkout, agent, call } = await composition()
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual({ host: 'local', cwd: root })
  expect(ctx.get('environmentOption'), 'the active environment stack has no user selection Remote').toBeDefined()
  let opens = 0
  ctx.environments.register({ id: ctx.environments.id('sleeping'), label: 'Sleeping SSH', kind: 'ssh' }, () => {
    opens++
    return Promise.reject(new Error('External provider stays disconnected'))
  })
  expect(await call('list')).toEqual([
    { id: 'local', label: 'Local', kind: 'local' },
    { id: 'checkout', label: 'Checkout', kind: 'local' },
    { id: 'sleeping', label: 'Sleeping SSH', kind: 'ssh' },
  ])
  expect(await call('current', { sessionId: agent.id })).toEqual({ host: 'local', cwd: root })
  expect(opens).toBe(0)
  expect(agent.session.snapshotEvents().map(pluginRecordOf).filter(value => value?.type === 'plugin:tool-environment/selection')).toEqual([])
  const committed = await call('setSelection', { sessionId: agent.id, selection: { host: 'checkout', cwd: 'nested' } })
  expect(committed).toEqual({ host: 'checkout', cwd: join(checkout, 'nested') })
  expect(await call('current', { sessionId: agent.id })).toEqual(committed)
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toEqual(committed)
  expect(ctx.workingDirectory.get(agent.session)).toBe(root)
  await ctx.sessions.flush(agent.session)
  await using stored = await ctx.sessionPersistence.open(agent.id, 'read')
  const records = (await stored.read()).events.map(pluginRecordOf).filter(value => value?.type === 'plugin:tool-environment/selection')
  expect(records).toHaveLength(1)
  expect(records[0]?.data).toEqual(committed)
  const before = agent.session.snapshotEvents().length
  await expect(call('setSelection', { sessionId: agent.id, selection: { host: 'checkout', cwd: 'missing' } })).rejects.toMatchObject({ code: 'environmentOption/refused' })
  await expect(call('setSelection', { sessionId: agent.id, selection: { host: 'removed', cwd: root } })).rejects.toMatchObject({ code: 'environmentOption/unavailable' })
  expect(agent.session.snapshotEvents()).toHaveLength(before)
  expect(await call('current', { sessionId: agent.id })).toEqual(committed)
  expect(opens).toBe(0)
})

it('refuses a granted non-owner at the concrete Remote and names the exact Session resource', async () => {
  const { ctx, agent, call } = await composition()
  const resources: unknown[] = []
  const actions = ['environmentOption/list', 'environmentOption/current', 'environmentOption/setSelection'] as const
  const globalCondition: RemoteAccessCondition<'global'> = (request) => {
    resources.push(request.resource); return { kind: 'allow' }
  }
  const sessionCondition: RemoteAccessCondition<'session'> = (request) => {
    resources.push(request.resource); return { kind: 'allow' }
  }
  const bindings: readonly RemoteAccessBinding[] = [
    { role: { name: 'fixture-global', resource: 'global', actions }, resource: { kind: 'global' },
      condition: globalCondition },
    { role: { name: 'fixture-session', resource: 'session', actions }, resource: { kind: 'session', id: agent.id },
      condition: sessionCondition },
  ]
  ctx.remoteAccess.registerPolicy('environment-ui-guest', { bindings: () => bindings })
  const guest = new Peer(ctx, { principal: { kind: 'environment-ui-guest' } })
  await expect(call('list', {}, guest)).rejects.toMatchObject({ code: 'environmentOption/owner-only' })
  await expect(call('current', { sessionId: agent.id }, guest)).rejects.toMatchObject({ code: 'environmentOption/owner-only' })
  await expect(call('setSelection', { sessionId: agent.id, selection: { host: 'local', cwd: '.' } }, guest))
    .rejects.toMatchObject({ code: 'environmentOption/owner-only' })
  expect(resources).toEqual([{ kind: 'global' }, { kind: 'session', id: agent.id }, { kind: 'session', id: agent.id }])
  await expect(call('current', { sessionId: SessionId('never-opened') })).rejects.toMatchObject({ code: 'environmentOption/session-unavailable' })
  expect(ctx.agents.get(SessionId('never-opened'))).toBeUndefined()
})

it('withdraws the real Remote with its Loader fiber', async () => {
  const { ctx, agent, call } = await composition()
  expect(await call('current', { sessionId: agent.id })).toMatchObject({ host: 'local' })
  const entry = [...ctx.loader.entries()].find(value => value.options.name === 'cordis:feature')
  if (entry?.fiber === undefined) throw new Error('The environment UI Host did not activate through Loader')
  const first = entry.fiber.dispose()
  ctx.loader.remove(entry.id)
  await first
  expect(ctx.get('environmentOption')).toBeUndefined()
  await expect(call('list')).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' })
  expect(ctx.toolEnvironments.selectionOf(agent.session)).toMatchObject({ host: 'local' })
})
