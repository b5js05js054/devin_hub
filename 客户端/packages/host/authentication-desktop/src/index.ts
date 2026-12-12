/** Private Desktop verifier plugin. Its startup secret is supplied in memory by the IPC owner. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-authentication'
import { timingSafeEqual } from 'node:crypto'

/** Stable plugin name. */
export const name = 'host-authentication-desktop'
/** The shared verifier registry is supplied by Connection. */
export const inject = ['connection.authentication']
/** Private startup input, never a persisted token or renderer injection. */
export interface Config {
  /** Read a validated 32-byte base64url secret from the owning process. */
  readSecret: () => string
}
/**
 * Register Desktop private admission.
 * @param ctx - scope owning its verifier.
 * @param config - in-memory startup reader.
 */
export function apply(ctx: Context, config: Config): void {
  const secret = config.readSecret()
  if (!/^[A-Za-z0-9_-]{43}$/u.test(secret) || Buffer.from(secret, 'base64url').toString('base64url') !== secret) {
    throw new TypeError('Desktop authentication requires a private 32-byte base64url startup secret')
  }
  const expected = Buffer.from(secret, 'ascii')
  const peer = ctx['connection.authentication'].createPeer({ principal: { kind: 'owner' } })
  ctx['connection.authentication'].register({
    authenticate(request) {
      const cookie = request.headers instanceof Headers ? request.headers.get('cookie') : request.headers.cookie
      if (typeof cookie !== 'string') return undefined
      let value: string | undefined
      for (const part of cookie.split(';')) {
        const equals = part.indexOf('=')
        if (equals < 0 || part.slice(0, equals).trim() !== 'dsh-desktop-session') continue
        if (value !== undefined) return undefined
        value = part.slice(equals + 1).trim()
      }
      if (value === undefined || !/^[A-Za-z0-9_-]{43}$/u.test(value)) return undefined
      const actual = Buffer.from(value, 'ascii')
      return actual.length === expected.length && timingSafeEqual(actual, expected) ? { peer, purpose: 'browser' } : undefined
    },
  })
}
