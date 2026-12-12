/** Session-scoped review presentation; all remote content is rendered as inert text. */
import { useId, useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { reviewAddress } from './resource.ts'
import css from './ForgePanel.module.css'

type Props = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'forgePanel'>

/** @param props - renderer-derived Session, permission, resource and locale seats. @returns an explicit-read header panel. */
export function ForgePanel({ sessionId, useAccess, useResource, t }: Props) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [request, setRequest] = useState({ address: '', attempt: 0 })
  const panelId = useId()
  const allowed = useAccess('forgePanel/read')
  const resource = useResource<'forge-review'>(open && allowed ? request.address : '')
  const busy = resource.status === 'loading'
  const value = resource.status === 'live' ? resource.value : undefined
  if (!allowed) return null
  let failure: 'failed' | 'ownerRequired' | 'sessionUnavailable' | 'unsupported' | 'stale' = 'failed'
  if (resource.failure?.code === 'forgePanel/owner-required') failure = 'ownerRequired'
  else if (resource.failure?.code === 'forgePanel/session-unavailable') failure = 'sessionUnavailable'
  else if (resource.failure?.code === 'forgePanel/read-failed') {
    if (resource.failure.details.code === 'FORGE_UNSUPPORTED') failure = 'unsupported'
    else if (resource.failure.details.code === 'FORGE_STALE') failure = 'stale'
  }
  return <div className={css.root}>
    <Button variant="toolbar" aria-expanded={open} aria-controls={panelId} onClick={() => { setOpen(!open) }}>
      {t('title')}
    </Button>
    {open ? <section className={css.panel} id={panelId} aria-label={t('title')}>
      <header className={css.header}>
        <h2>{t('title')}</h2>
        <Button size="sm" onClick={() => { setOpen(false) }}>{t('close')}</Button>
      </header>
      <p className={css.note}>{t('intro')}</p>
      <form className={css.form} onSubmit={(event) => {
        event.preventDefault()
        if (busy || url.trim() === '') return
        setRequest(previous => ({ attempt: previous.attempt + 1, address: reviewAddress(sessionId, url.trim(), previous.attempt + 1) }))
      }}>
        <label className={css.field}>{t('url')}
          <Input type="url" value={url} required disabled={busy} autoComplete="off"
            onChange={(event) => { setUrl(event.target.value) }} />
        </label>
        <Button type="submit" variant="primary" disabled={busy || url.trim() === ''}>{t('read')}</Button>
      </form>
      <div className={css.content} aria-busy={busy}>
        {busy ? <p role="status">{t('loading')}</p> : null}
        {resource.status === 'failed' ? <p role="alert" className={css.error}>{t(failure)}</p> : null}
        {request.address === '' ? <p className={css.note}>{t('idle')}</p> : null}
        {value === undefined ? null : <>
          <h3 className={css.title}>{value.title}</h3>
          <p className={css.reference}>{value.ref.url}</p>
          <dl className={css.metadata}>
            <dt>{t('state')}</dt><dd>{value.state}{value.draft ? ` (${t('draft')})` : ''}</dd>
            <dt>{t('head')}</dt><dd>{value.head}</dd>
            <dt>{t('base')}</dt><dd>{value.base}</dd>
          </dl>
          <h3>{t('checks')}</h3>
          {value.checks.length === 0 ? <p className={css.note}>{t('emptyChecks')}</p> : <ul className={css.checks}>
            {value.checks.map((check, index) => <li key={`${check.name}:${index}`}>
              <span>{check.name}</span><span>{t(`check.${check.state}`)}</span>
            </li>)}
          </ul>}
          <h3>{t('diff')}</h3>
          <pre className={css.diff} tabIndex={0} aria-label={t('diff')}>{value.diff || t('emptyDiff')}</pre>
          <h3>{t('discussions')}</h3>
          {value.discussions.length === 0 ? <p className={css.note}>{t('emptyDiscussions')}</p> : <div className={css.discussions}>
            {value.discussions.map((discussion, index) => <article key={`${discussion.id}:${index}`}>
              <header>{discussion.author}{discussion.resolved === null ? null : <span>
                {t(discussion.resolved ? 'discussion.resolved' : 'discussion.open')}
              </span>}</header>
              <p>{discussion.body}</p>
            </article>)}
          </div>}
        </>}
      </div>
      <aside className={css.note}><p>{t('writesUnsupported')}</p><p>{t('writesDefault')}</p></aside>
    </section> : null}
  </div>
}
