/** Credential purpose is independent of Peer identity and verifier lifetime. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'
import Authentication from '../src/index.ts'

it('defaults legacy verifiers to browser and preserves explicit API identity until provider withdrawal', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Authentication)
  const provider = ctx.plugin({ inject: ['connection.authentication'], apply(owner: Context) {
    const registry = owner['connection.authentication']
    const browser = registry.createPeer({ principal: { kind: 'owner' } })
    const api = registry.createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
    registry.register({ authenticate: request => {
      const purpose = request.headers instanceof Headers ? request.headers.get('x-test-purpose') : request.headers['x-test-purpose']
      if (purpose === 'legacy') return browser
      if (purpose === 'api') return { peer: api, purpose: 'api' }
      return undefined
    } })
  } })
  await provider.await()
  const registry = ctx['connection.authentication']
  const browser = registry.authenticate({ headers: { 'x-test-purpose': 'legacy' } })
  const api = registry.authenticate({ headers: { 'x-test-purpose': 'api' } })
  if ('rejection' in browser || 'rejection' in api) throw new Error('Registered credentials were refused')
  expect(browser.purpose).toBe('browser')
  expect(api.purpose).toBe('api')
  expect(browser.peer).not.toBe(api.peer)
  expect(api.peer.principal).toEqual({ kind: 'owner' })
  expect(api.peer.interactions).toBe('none')
  await provider.dispose()
  expect(browser.peer.signal.aborted).toBe(true)
  expect(api.peer.signal.aborted).toBe(true)
  expect(registry.authenticate({ headers: { 'x-test-purpose': 'api' } })).toEqual({ rejection: 401 })
})
