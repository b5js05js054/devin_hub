/** Ephemeral explicit-query state, discarded when its file/session/position identity changes. */
import { useEffect, useRef, useState } from 'react'
import type { AuxiliaryLocaleKey } from './locales.ts'
import { auxiliaryErrorKey } from './errors.ts'

type QueryState<T> =
  | { readonly kind: 'idle' | 'loading' }
  | { readonly kind: 'ready'; readonly value: T }
  | { readonly kind: 'failed'; readonly error: AuxiliaryLocaleKey }

/** Own one cancellable read; no caching, subscriptions or implicit fetching.
 * @param identity - the session and source data this query describes.
 * @returns local state and explicit run/cancel operations.
 */
export function useReadOnlyQuery<T>(identity: string): {
  readonly state: QueryState<T>
  readonly run: (read: (signal: AbortSignal) => Promise<T>) => Promise<void>
  readonly cancel: () => void
} {
  const [snapshot, setSnapshot] = useState<{ readonly identity: string; readonly state: QueryState<T> }>({ identity, state: { kind: 'idle' } })
  const request = useRef<AbortController>()
  if (snapshot.identity !== identity) setSnapshot({ identity, state: { kind: 'idle' } })
  useEffect(() => () => { request.current?.abort() }, [identity])
  const cancel = (): void => {
    request.current?.abort()
    setSnapshot({ identity, state: { kind: 'idle' } })
  }
  const run = async (read: (signal: AbortSignal) => Promise<T>): Promise<void> => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setSnapshot({ identity, state: { kind: 'loading' } })
    let value: T
    try {
      value = await read(controller.signal)
    } catch (error: unknown) {
      // Abort is silent; all other failures remain visible in this tool.
      if (!controller.signal.aborted) setSnapshot({ identity, state: { kind: 'failed', error: auxiliaryErrorKey(error) } })
      return
    }
    if (!controller.signal.aborted) setSnapshot({ identity, state: { kind: 'ready', value } })
  }
  return { state: snapshot.identity === identity ? snapshot.state : { kind: 'idle' }, run, cancel }
}
