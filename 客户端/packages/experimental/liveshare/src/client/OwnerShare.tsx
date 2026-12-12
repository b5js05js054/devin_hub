/** Owner-local share form; grants remain Host-owned until the owner explicitly stops them. */
import { useState } from 'react'
import { Button, Checkbox, IconShareOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createOwnerShareStore, OwnerShareInjected } from './ui.ts'
import css from './LiveShare.module.css'

type Props = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'liveshare'>
  & PropsStore<ReturnType<typeof createOwnerShareStore>> & InjectFace<OwnerShareInjected>

/** @param props - registration-derived state, commands and locale. @returns the header action and its dialog. */
export function OwnerShare({ useStore, grant, stop, t }: Props) {
  const state = useStore(value => value)
  const [open, setOpen] = useState(false)
  const [providerId, setProviderId] = useState('')
  const [tenantId, setTenantId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [read, setRead] = useState(true)
  const [write, setWrite] = useState(false)
  const [fork, setFork] = useState(false)
  const busy = state.phase === 'granting' || state.phase === 'stopping'
  const invalid = !providerId.trim() || !tenantId.trim() || !subjectId.trim()
  const failed = state.phase === 'grantFailed' || state.phase === 'stopFailed'
  return <>
    <Button variant="toolbar" onClick={() => { setOpen(true) }} aria-label={t('owner.title')}>
      <IconShareOutlineRegular size={16} />{t('owner.title')}
    </Button>
    <Modal open={open} title={t('owner.title')} closeLabel={t('close')} onClose={() => { setOpen(false) }}
      description={t('owner.description')}>
      <form className={css.form} onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !invalid) grant(state.shareId, { providerId: providerId.trim(), tenantId: tenantId.trim(),
          subjectId: subjectId.trim() }, { read, write, fork })
      }}>
        <label className={css.field}>{t('identity.provider')}
          <Input data-modal-autofocus value={providerId} disabled={busy} required autoComplete="off"
            onChange={(event) => { setProviderId(event.target.value) }} />
        </label>
        <label className={css.field}>{t('identity.tenant')}
          <Input value={tenantId} disabled={busy} required autoComplete="off" onChange={(event) => { setTenantId(event.target.value) }} />
        </label>
        <label className={css.field}>{t('identity.person')}
          <Input value={subjectId} disabled={busy} required autoComplete="off" onChange={(event) => { setSubjectId(event.target.value) }} />
        </label>
        <fieldset className={css.permissions} disabled={busy}>
          <legend>{t('permissions.title')}</legend>
          <Checkbox checked={read} onChange={setRead} label={t('permissions.read')} />
          <Checkbox checked={write} onChange={setWrite} label={t('permissions.write')} />
          <Checkbox checked={fork} onChange={setFork} label={t('permissions.fork')} />
        </fieldset>
        <p className={css.note}>{t('tools.denied')}</p>
        {state.shareId === null ? null : <div className={css.shareId}>
          <span>{t('owner.shareId')}</span><output aria-label={t('owner.shareId')}>{state.shareId}</output>
          <p>{t('owner.keepId')}</p>
        </div>}
        {state.phase === 'idle' ? null : <p role={failed ? 'alert' : 'status'} className={css.note}>
          {t(`owner.${state.phase}`)}
        </p>}
        <div className={css.actions}>
          {state.shareId === null ? null : <Button variant="outline" disabled={busy} onClick={() => {
            if (state.shareId !== null) stop(state.shareId)
          }}>{t('owner.stop')}</Button>}
          <Button type="submit" variant="primary" disabled={busy || invalid}>{t('owner.grant')}</Button>
        </div>
      </form>
    </Modal>
  </>
}
