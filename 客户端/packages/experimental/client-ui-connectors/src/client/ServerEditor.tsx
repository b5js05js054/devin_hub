/** Local unsaved form; validation failures leave every entered value in place. */
import { useState } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { validateDraft } from '../server-form.ts'
import type { DraftRow, ServerDraft } from '../types.ts'
import type { ConnectorsKey } from './locales.ts'
import css from './ConnectorsPage.module.css'

function Rows(props: { readonly rows: readonly DraftRow[]; readonly onChange: (rows: readonly DraftRow[]) => void; readonly t: Translate<ConnectorsKey> }) {
  const { rows, onChange, t } = props
  return <div className={css.form}>{rows.map((row, index) => <div className={css.choice} key={index}>
    <Input aria-label={t('key')} value={row.key} onChange={event => onChange(rows.map((old, at) => at === index ? { ...old, key: event.target.value } : old))} />
    <Input aria-label={t('value')} type={row.secret ? 'password' : 'text'} value={row.value} onChange={event => onChange(rows.map((old, at) => at === index ? { ...old, value: event.target.value } : old))} />
    <label><input type="checkbox" checked={row.secret} onChange={event => onChange(rows.map((old, at) => at === index ? { ...old, secret: event.target.checked } : old))} />{t('secret')}</label>
    <Button onClick={() => onChange(rows.filter((_, at) => at !== index))}>{t('remove')}</Button>
  </div>)}<Button onClick={() => onChange([...rows, { key: '', value: '', secret: true }])}>{t('addRow')}</Button></div>
}

/** @param props - initial values and explicit save/cancel commands. @returns modal retaining unsaved secret values only in local React state. */
export function ServerEditor(props: { readonly initial: ServerDraft; readonly editing: boolean; readonly busy: boolean; readonly failed: boolean; readonly t: Translate<ConnectorsKey>; readonly save: (draft: ServerDraft) => void; readonly close: () => void }) {
  const { t } = props
  const [draft, setDraft] = useState(props.initial)
  const [invalid, setInvalid] = useState(false)
  const field = (key: 'name'|'url'|'command'|'cwd'|'token'|'clientId'|'scope') => <label className={css.field}>{t(key)}<Input disabled={props.busy || key === 'name' && props.editing} type={key === 'token' ? 'password' : 'text'} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>
  return <Modal open title={props.editing ? t('edit') : t('add')} closeLabel={t('close')} onClose={props.close}>
    <form className={css.form} onSubmit={event => { event.preventDefault(); const problems = validateDraft(draft, [], {}); setInvalid(problems.length > 0); if (problems.length === 0) props.save(draft) }}>
      {field('name')}<div className={css.choice}>{(['streamable-http', 'stdio'] as const).map(transport => <Button key={transport} aria-pressed={draft.transport === transport} disabled={props.busy} onClick={() => setDraft({ ...draft, transport })}>{t(transport === 'stdio' ? 'stdio' : 'http')}</Button>)}</div>
      {draft.transport === 'stdio' ? <>{field('command')}{field('cwd')}<label className={css.field}>{t('args')}<textarea value={draft.args.join('\n')} onChange={event => setDraft({ ...draft, args: event.target.value.split('\n') })} /></label><h4>{t('env')}</h4><Rows rows={draft.env} onChange={env => setDraft({ ...draft, env })} t={t} /></>
        : <>{field('url')}<h4>{t('headers')}</h4><Rows rows={draft.headers} onChange={headers => setDraft({ ...draft, headers })} t={t} /><h4>{t('auth')}</h4><div className={css.choice}>{(['none','token','oauth'] as const).map(auth => <Button key={auth} aria-pressed={draft.auth === auth} onClick={() => setDraft({ ...draft, auth })}>{t(auth)}</Button>)}</div>{draft.auth === 'token' ? field('token') : draft.auth === 'oauth' ? <>{field('clientId')}{field('scope')}</> : null}</>}
      <p>{t('disabledHint')}</p>{invalid || props.failed ? <p role="alert" className={css.error}>{t(invalid ? 'required' : 'failed')}</p> : null}
      <div className={css.actions}><Button variant="primary" type="submit" disabled={props.busy}>{t('save')}</Button><Button disabled={props.busy} onClick={props.close}>{t('cancel')}</Button></div>
    </form>
  </Modal>
}
