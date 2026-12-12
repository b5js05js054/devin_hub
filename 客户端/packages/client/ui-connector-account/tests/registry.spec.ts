/** Connector account registration is observable and removable through the public Host stream. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConnectorOperationId } from '../src/types.ts'
import ConnectorAccounts from '../src/index.ts'

it('publishes a contributed account and withdraws it with its exact disposer', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  expect(ConnectorAccounts, 'connector account registry is available').toBeTypeOf('function')
  await ctx.plugin(ConnectorAccounts)
  const accounts = ctx.get('connectorAccounts')
  if (!(accounts instanceof ConnectorAccounts)) throw new Error('Expected the Host connector account registry.')
  const stop = accounts.register({ key: 'fixture', packageName: 'fixture-app',
    source: { snapshot: () => ({ account: 'ready' }), refresh() {}, observe: () => () => {},
      start: () => brandString<ConnectorOperationId>('fixture-operation'), cancel: async () => {} }, operations: [], copy: { title: 'Fixture', hint: 'Fixture account', activation: { title: 'Fixture', body: 'Connect fixture', connect: 'Connect' } },
    present: () => ({ phase: 'connected', status: { en: 'Connected', zh: '已连接' }, buttons: [], notes: [] }),
  })
  const abort = new AbortController()
  const stream = accounts.watch(abort.signal)[Symbol.asyncIterator]()
  const baseline = await stream.next()
  if (baseline.done === true) throw new Error('Expected the registered account snapshot.')
  expect(baseline.value.accounts.map(row => row.key)).toEqual(['fixture'])
  stop()
  const withdrawn = await stream.next()
  if (withdrawn.done === true) throw new Error('Expected the withdrawn account snapshot.')
  expect(withdrawn.value.accounts).toEqual([])
  abort.abort()
  await stream.return?.()
})
