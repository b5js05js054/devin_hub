/** Official bundle actions consume only the card-bound command and authoritative receipt. */
import { useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './index.ts'

type Props = PropsRuntime<'action.cards.body'> & PropsLocale<'pluginRecommendations'>
export function Recommendation({ act, decision, t }: Props) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const running = useRef(false)
  const enable = async (): Promise<void> => {
    if (running.current) return
    running.current = true
    setPending(true)
    setFailed(false)
    try {
      const result = await act('enable')
      setFailed(result === undefined || result.status === 'refused' || result.status === 'unconfirmed')
    } catch (_unconfirmed) { setFailed(true) }
    finally { running.current = false; setPending(false) }
  }
  if (decision?.phase === 'dismissed') return null
  if (decision?.phase === 'enabled') return <p role="status">
    {decision.data?.['application'] === 'restart-required' ? t('restart') : t('enabled')}
  </p>
  return <>
    {failed || decision?.phase === 'failed' ? <p role="alert">{t('failed')}</p> : null}
    <Button size="sm" disabled={pending} onClick={() => { void enable() }}>{pending ? t('pending') : t('enable')}</Button>
  </>
}
