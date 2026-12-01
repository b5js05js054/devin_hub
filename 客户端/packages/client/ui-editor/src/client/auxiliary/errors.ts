/** Localized classification of Remote failures; raw Host messages are not UI copy. */
import type { AuxiliaryLocaleKey } from './locales.ts'

/** Select actionable copy using the stable error code, never its message.
 * @param error - a Remote failure or an unexpected rejected value.
 * @returns the locale key owned by the auxiliary tools.
 */
export function auxiliaryErrorKey(error: unknown): AuxiliaryLocaleKey {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  // Remote codes are merge-extensible. Unrecognized provider/carrier failures
  // stay failures and use the generic retry instruction.
  switch (code) {
    case 'ide-git/not-repository': return 'notRepository'
    case 'ide-git/unavailable': return 'gitUnavailable'
    case 'ide-git/session-unavailable': return 'sessionUnavailable'
    case 'ide-language/unavailable': return 'languageUnavailable'
    case 'remote-access/denied':
    case 'ide-host/denied': return 'denied'
    case 'ide-host/outside-workspace': return 'outsideWorkspace'
    case 'ide-host/not-found': return 'notFound'
    case 'ide-host/not-file': return 'notFile'
    case 'ide-host/timeout': return 'timeout'
    case 'ide-host/too-large': return 'tooLarge'
    default: return 'readFailed'
  }
}
