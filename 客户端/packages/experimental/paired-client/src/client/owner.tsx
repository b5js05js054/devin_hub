/** One Session's invitation, live permissions and manually accepted draft. */
import { useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PairKey } from './locales.ts'
import css from './owner.module.css'

type Props = Pick<PropsRuntime<'conversation.session.header.utilities'>, 'inputActions' | 'useResource'> & PropsLocale<'paired-client'> & {
  address: string
  invite(): Promise<{ secret: string }>
  right(connection: string, right: 'view' | 'input', value: boolean): Promise<unknown>
  revoke(grant: string): Promise<unknown>
  take(connection: string, id: string): Promise<{ text: string }>
}

/**
 * Show the pairing controls for this exact header's Session.
 * @param props - scoped input actions, resource and locale supplied by the renderer.
 * @returns the header action and its focus-managed dialog.
 */
export function PairButton(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="toolbar" aria-haspopup="dialog" onClick={() => setOpen(true)}>{props.t('title')}</Button>
    <Modal open={open} onClose={() => setOpen(false)} title={props.t('title')} description={props.t('intro')} closeLabel={props.t('close')}>
      {open && <Controls key={props.address} {...props} />}
    </Modal>
  </>
}

function Controls({ t, address, useResource, inputActions, invite, revoke, take, right }: Props) {
  const [generation, refresh] = useState(0)
  const resource = useResource<'paired-client'>(address + '?read=' + generation)
  const status = resource.value
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<PairKey>()
  const [fallback, setFallback] = useState('')
  async function act(action: () => Promise<void>) {
    setBusy(true)
    setNotice(undefined)
    try { await action() } catch { setNotice('failed') }
    finally { setBusy(false); refresh(previous => previous + 1) }
  }
  const expires = status?.expiresAt
  const grant = status?.grant
  const connection = status?.connection
  return <div className={css.panel}>
    {status === undefined && <p role="status">{t('loading')}</p>}
    {status === null && <p role="alert">{t('failed')}</p>}
    {status?.phase === 'none' && <><p>{t('none')}</p><Button data-modal-autofocus variant="primary" disabled={busy} onClick={() => void act(async () => {
      const { secret } = await invite()
      const url = new URL('paired-client', document.baseURI)
      url.hash = secret
      setLink(url.href)
    })}>{t('invite')}</Button></>}
    {status?.phase === 'invited' && <>
      <p role="status">{t('waiting')}</p>
      {link && <><label>{t('link')}<input readOnly value={link} autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()} /></label>
        <p>{t('share')}</p><Button variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setNotice('copied') } catch { setNotice('copyHelp') }
        }}>{t('copy')}</Button></>}
    </>}
    {connection && status && <>
      <section aria-label={t('connected')}><h3>{t('connected')}</h3>
        <p>{t('code')} <strong className={css.code}>{connection.slice(0, 8)}</strong></p>
      </section>
      <fieldset disabled={busy}>
        {(['view', 'input'] as const).map(key => <label key={key} className={css.toggle}>
          <input type="checkbox" checked={status[key]} onChange={event => {
            const value = event.currentTarget.checked
            void act(async () => { await right(connection, key, value) })
          }} />{t(key)}</label>)}
      </fieldset>
      {status.input && status.draft && <section><h3>{t('review')}</h3><p className={css.submission}>{status.draft.text}</p>
        <div className={css.actions}><Button disabled={busy} variant="primary" onClick={() => void act(async () => {
          const span = inputActions.captureInsertion()
          const { text } = await take(connection, status.draft!.id)
          if (inputActions.insertText(text, span)) { setNotice('applied'); setFallback('') }
          else { setFallback(text); setNotice('copyFallback') }
        })}>{t('take')}</Button><Button disabled={busy} onClick={() => void act(async () => {
          await take(connection, status.draft!.id)
        })}>{t('discard')}</Button></div></section>}
    </>}
    {status?.phase === 'offline' && <p role="status">{t('offline')}</p>}
    {expires && <small>{t('expires', { time: new Date(expires).toLocaleTimeString() })}</small>}
    {grant && <Button variant="outline" disabled={busy} onClick={() => void act(async () => { await revoke(grant); setLink(''); setFallback('') })}>{t('revoke')}</Button>}
    {notice && <p role={notice === 'failed' ? 'alert' : 'status'}>{t(notice)}</p>}
    {fallback && <p className={css.submission}>{fallback}</p>}
  </div>
}
