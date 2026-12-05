/** The owner grants permissions to the current device connection, never to an invitation. */
import { Context } from '@deepseek-ai/cordis'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Pairings } from '../src/pairings.ts'

function open() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const pairs = new Pairings(principal => new Peer(ctx, { principal, interactions: 'none' }), () => {})
  onTestFinished(() => pairs.close())
  return pairs
}
const atlas = SessionId('atlas')
const press = SessionId('press')

it('consumes one invitation and binds separate permissions to just the selected session and current Peer', () => {
  const pairs = open()
  const invite = pairs.invite(atlas)
  expect(pairs.status(atlas)).not.toHaveProperty('secret')
  expect(pairs.join('invalid')).toBeUndefined()
  const first = pairs.join(invite.secret)!
  expect(first.peer.principal.kind).toBe('paired-browser')
  expect(pairs.join(invite.secret)).toBeUndefined()
  expect(pairs.permits(first.peer, 'view')).toBe(false)
  expect(pairs.input(first.peer, 'sample')).toBe(false)
  expect(pairs.set(press, first.peer.id, true, true)).toBe(false)
  expect(pairs.set(atlas, first.peer.id, true, false)).toBe(true)
  expect(pairs.permits(first.peer, 'view')).toBe(true)
  expect(pairs.input(first.peer, 'sample')).toBe(false)
  expect(pairs.set(atlas, first.peer.id, false, true)).toBe(true)
  expect(pairs.permits(first.peer, 'view')).toBe(false)
  expect(pairs.input(first.peer, 'sample')).toBe(true)
  expect(pairs.status(atlas).draft?.text).toBe('sample')
  expect(pairs.status(press).draft).toBeUndefined()
})

it('re-authenticates a disconnected browser, rotates its proof and refuses stale approvals', () => {
  const pairs = open()
  const first = pairs.join(pairs.invite(atlas).secret)!
  pairs.set(atlas, first.peer.id, true, true)
  expect(pairs.resume(first.resume)).toBeUndefined()
  pairs.leave(first.peer)
  expect(pairs.status(atlas).phase).toBe('offline')
  expect(pairs.permits(first.peer, 'view')).toBe(false)
  const second = pairs.resume(first.resume)!
  expect(second.peer.id).not.toBe(first.peer.id)
  expect(second.peer.principal).toEqual(first.peer.principal)
  expect(second.resume).not.toBe(first.resume)
  expect(pairs.set(atlas, first.peer.id, true, true)).toBe(false)
  expect(pairs.status(atlas)).toMatchObject({ view: false, input: false })
  pairs.leave(second.peer)
  expect(pairs.resume(first.resume)).toBeUndefined()
  const third = pairs.resume(second.resume)!
  const grant = pairs.status(atlas).grant!
  expect(pairs.revoke(press, grant)).toBe(false)
  expect(pairs.revoke(atlas, grant)).toBe(true)
  expect(pairs.input(third.peer, 'after revocation')).toBe(false)
  expect(pairs.resume(third.resume)).toBeUndefined()
})

it('expires both an unused invitation and an active grant without another owner gesture', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const pairs = open()
  const invite = pairs.invite(atlas)
  vi.advanceTimersByTime(5 * 60_000)
  expect(pairs.join(invite.secret)).toBeUndefined()
  const first = pairs.join(pairs.invite(atlas).secret)!
  pairs.set(atlas, first.peer.id, true, true)
  vi.advanceTimersByTime(30 * 60_000)
  expect(pairs.permits(first.peer, 'view')).toBe(false)
  expect(pairs.resume(first.resume)).toBeUndefined()
  expect(pairs.status(atlas).phase).toBe('none')
})
