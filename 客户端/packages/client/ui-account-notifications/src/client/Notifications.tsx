/** Foreground notification card: plain server text and explicit actions, without credential access. */
import { useEffect, useRef } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountNotification, AccountNotificationId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { NotificationState } from '../types.ts'
import type {} from './index.ts'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import css from './Notifications.module.css'

/** Private controller facts and commands. */
export interface NotificationInjected {
  readonly hooks: { notifications: HostObservable<NotificationState> }
  readonly retry: () => void
  readonly shown: (id: AccountNotificationId) => void
  readonly ctaClicked: (id: AccountNotificationId) => void
  readonly dismiss: (id: AccountNotificationId) => void
}
type Props = PropsRuntime<'settings.launcher.notifications'> & PropsLocale<'accountNotifications'> & InjectFace<NotificationInjected>
/** @param props - launcher visibility, account route, and framework-bound state. @returns the foreground card and read status. */
export function Notifications({ visible, openAccount, useNotifications, retry, shown, ctaClicked, dismiss, t }: Props) {
  const state = useNotifications(value => value)
  const foreground = state.notices[0]
  if (!visible) return null
  if (state.status === 'unavailable') return <p role="status">{t('unavailable')}</p>
  return <>
    {state.status === 'loading' ? <p role="status">{t('loading')}</p> : null}
    {state.status === 'failed' ? <><p role="alert">{t('failed')}</p><Button size="sm" onClick={retry}>{t('retry')}</Button></> : null}
    {foreground === undefined ? null : <Notice key={foreground.id} notice={foreground} closeLabel={t('close')}
      openAccount={openAccount} shown={shown} ctaClicked={ctaClicked} dismiss={dismiss} />}
  </>
}

function Notice({ notice, closeLabel, openAccount, shown, ctaClicked, dismiss }: {
  readonly notice: AccountNotification
  readonly closeLabel: string
  readonly openAccount: () => void
  readonly shown: NotificationInjected['shown']
  readonly ctaClicked: NotificationInjected['ctaClicked']
  readonly dismiss: NotificationInjected['dismiss']
}) {
  const card = useRef<HTMLElement>(null)
  const reported = useRef(false)
  useEffect(() => {
    const element = card.current
    if (element === null || reported.current || typeof IntersectionObserver === 'undefined') return
    let intersecting = false
    let cancel: (() => void) | undefined
    const visible = (): boolean => intersecting && document.visibilityState !== 'hidden' && !element.closest('[hidden], [inert]')
    const attempt = (): void => {
      if (reported.current || cancel !== undefined || !visible()) return
      cancel = afterPaint(() => {
        cancel = undefined
        if (reported.current || !visible()) return
        reported.current = true
        shown(notice.id)
      })
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) { intersecting = entry.isIntersecting; attempt() }
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', attempt)
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', attempt); cancel?.() }
  }, [notice.id, shown])
  const occurrences = new Map<string, number>()
  return <section ref={card} className={css.card} aria-label={notice.title}>
    <h3>{notice.title}</h3><p>{notice.body}</p>
    <div className={css.actions}>
      {notice.actions.map((action) => {
        const target = JSON.stringify(action.target)
        const occurrence = occurrences.get(target) ?? 0
        occurrences.set(target, occurrence + 1)
        return <Button key={target + ':' + occurrence} size="sm" variant={action.style === 'primary' ? 'primary' : 'outline'}
          onClick={() => {
            switch (action.target.type) {
              case 'app_route': ctaClicked(notice.id); openAccount(); break
              case 'dismiss': dismiss(notice.id); break
              default: assertNever(action.target)
            }
          }}>{action.label}</Button>
      })}
      <Button size="sm" aria-label={closeLabel} onClick={() => { dismiss(notice.id) }}>{closeLabel}</Button>
    </div>
  </section>
}

/** A frame callback precedes paint; the following task reports only if the card stayed visible. */
function afterPaint(run: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') {
    const timer = setTimeout(run, 0)
    return () => { clearTimeout(timer) }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const frame = requestAnimationFrame(() => { timer = setTimeout(run, 0) })
  return () => { cancelAnimationFrame(frame); if (timer !== undefined) clearTimeout(timer) }
}

function assertNever(value: never): never { throw new Error('Unsupported notification action: ' + JSON.stringify(value)) }
