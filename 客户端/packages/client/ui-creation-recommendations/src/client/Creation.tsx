/** Explicit creation and recovery controls never infer installation from draft output. */
import { useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './index.ts'

type Props = PropsRuntime<'action.cards.body'> & PropsLocale<'creationRecommendations'>
export function Creation({ act, decision, t }: Props) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const running = useRef(false)
  const run = async (verb: string): Promise<void> => {
    if (running.current) return
    running.current = true
    setPending(true)
    setFailed(false)
    try {
      const result = await act(verb)
      setFailed(result === undefined || result.status === 'refused' || result.status === 'unconfirmed')
    } catch (_unconfirmed) { setFailed(true) }
    finally { running.current = false; setPending(false) }
  }
  if (decision?.phase === 'dismissed') return null
  const phase = decision?.phase
  const installed = phase === 'installed'
  const removed = phase === 'removed'
  const generating = phase === 'generating'
  const verb = installed ? 'undo' : removed ? 'restore' : 'create'
  return <>
    {failed || phase === 'failed' ? <p role="alert">{t('failed')}</p> : null}
    {generating ? <p role="status">{t('generating')}</p> : null}
    {installed ? <p role="status">{decision?.data?.['application'] === 'restart-required' ? t('restart') : t('installed')}</p> : null}
    {!generating ? <Button size="sm" disabled={pending} onClick={() => { void run(verb) }}>
      {pending ? t('pending') : installed ? t('undo') : removed ? t('restore') : t('create')}
    </Button> : null}
  </>
}
