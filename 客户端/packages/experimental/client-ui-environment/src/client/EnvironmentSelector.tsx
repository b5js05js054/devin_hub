/** Session-scoped selector: explicit gestures own draft/request state; committed display uses the existing projection. */
import { useCallback, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Input, MenuSurface, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-experimental-tool-environment/types'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { EnvironmentHost, EnvironmentSelectionRequest } from '../types.ts'
import type { EnvironmentInjected } from './face.ts'
import type { EnvironmentLocaleKey } from './locales.ts'
import css from './EnvironmentSelector.module.css'

/** Props remain derived from the existing header scope, feature injection and typed dictionary. */
export type EnvironmentSelectorProps = PropsRuntime<'conversation.session.header.utilities'>
  & InjectFace<EnvironmentInjected> & PropsLocale<'environmentSelector'>

type Issue = Extract<EnvironmentLocaleKey, 'unavailable' | 'refused' | 'denied' | 'sessionUnavailable'>
type Panel =
  | { status: 'closed' | 'loading' }
  | { status: 'error'; issue: Issue }
  | { status: 'ready' | 'saving'; hosts: readonly EnvironmentHost[]; draft: EnvironmentSelectionRequest; issue?: Issue }

function issueOf(code?: string): Issue {
  if (code === 'environmentOption/refused') return 'refused'
  if (code === 'environmentOption/owner-only' || code === 'remote-access/denied') return 'denied'
  if (code === 'environmentOption/session-unavailable') return 'sessionUnavailable'
  return 'unavailable'
}

/**
 * Render the current execution-host display and a keyboard-accessible confirmation dialog.
 * @param props - exact Session hooks, narrow user commands and localized labels.
 * @returns no entry for a denied or child Session; otherwise a stable trigger and its requested dialog.
 */
export function EnvironmentSelector({
  useSession, useProjection, useAccess, useRemoteAccess, load, select, t,
}: EnvironmentSelectorProps): ReactNode {
  const mayList = useRemoteAccess('environmentOption/list')
  const mayRead = useAccess('environmentOption/current')
  const maySet = useAccess('environmentOption/setSelection')
  const child = useSession(value => value.subagent !== null)
  const removed = useSession(value => value.removed)
  const projection = useProjection('toolEnvironment')
  const [panel, setPanel] = useState<Panel>({ status: 'closed' })
  const operation = useRef<AbortController | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const permitted = useRef(false)
  permitted.current = mayList && mayRead && maySet && !child && !removed
  const inputId = useId()
  const bindTrigger = useCallback((node: HTMLButtonElement | null) => {
    trigger.current = node
    if (node === null) { operation.current?.abort(); operation.current = null }
  }, [])
  const live = (control: AbortController): boolean =>
    operation.current === control && !control.signal.aborted && trigger.current !== null && permitted.current
  const close = (): void => {
    operation.current?.abort()
    operation.current = null
    setPanel({ status: 'closed' })
  }
  const open = async (): Promise<void> => {
    if (!permitted.current) return
    operation.current?.abort()
    const control = new AbortController()
    operation.current = control
    setPanel({ status: 'loading' })
    try {
      const answer = await load(control.signal)
      if (!live(control)) return
      if (!answer.hosts.ok) { setPanel({ status: 'error', issue: issueOf(answer.hosts.error.code) }); return }
      if (!answer.current.ok) {
        const issue = issueOf(answer.current.error.code)
        setPanel(issue === 'refused'
          ? { status: 'ready', hosts: answer.hosts.value, draft: { host: '', cwd: '' }, issue }
          : { status: 'error', issue })
        return
      }
      setPanel({ status: 'ready', hosts: answer.hosts.value, draft: { ...answer.current.value } })
    } catch (error) {
      if (live(control)) setPanel({ status: 'error', issue: issueOf(remoteErrorOf(error)?.code) })
    }
  }
  const confirm = async (): Promise<void> => {
    if (panel.status !== 'ready' || !permitted.current || panel.draft.cwd.trim() === ''
      || !panel.hosts.some(host => host.id === panel.draft.host)) return
    operation.current?.abort()
    const control = new AbortController()
    operation.current = control
    const draft = panel.draft
    const hosts = panel.hosts
    setPanel({ status: 'saving', hosts, draft })
    try {
      const result = await select(draft, control.signal)
      if (!live(control)) return
      if (result.ok) { close(); return }
      const issue = issueOf(result.error.code)
      setPanel(issue === 'refused' ? { status: 'ready', hosts, draft, issue } : { status: 'error', issue })
    } catch (error) {
      if (live(control)) setPanel({ status: 'error', issue: issueOf(remoteErrorOf(error)?.code) })
    }
  }
  if (!permitted.current) return null
  const selected = projection?.invalid ? null : projection?.selection
  const editable = panel.status === 'ready' || panel.status === 'saving' ? panel : undefined
  const busy = panel.status === 'loading' || panel.status === 'saving'
  const issue = panel.status === 'error' ? panel.issue : editable?.issue
  const tip = selected == null ? t('title') : `${selected.host}: ${selected.cwd}`
  return (<>
    <Tooltip label={tip} side="bottom" align="end" portal>
      <Button ref={bindTrigger} variant="toolbar" size="sm" aria-label={t('title')}
        aria-haspopup="dialog" aria-expanded={panel.status !== 'closed'} className={css.trigger}
        onClick={() => { void open() }}>
        <span className={css.triggerLabel}>{selected?.host ?? t('title')}</span>
      </Button>
    </Tooltip>
    <Modal open={panel.status !== 'closed'} onClose={close} title={t('title')} closeLabel={t('close')}
      description={t('description')} {...css.dialog === undefined ? {} : { className: css.dialog }}>
      <div className={css.body} aria-busy={busy}>
        {busy && <p role="status">{t(panel.status === 'saving' ? 'saving' : 'loading')}</p>}
        {issue !== undefined && <p role="alert" className={css.error}>{t(issue)}</p>}
        {editable !== undefined && (<>
          {editable.hosts.length === 0 ? <p role="status">{t('empty')}</p> : (
            <MenuSurface role="group" aria-label={t('hosts')} className={css.hosts}>
              {editable.hosts.map(host => <Button key={host.id} variant="ghost"
                aria-pressed={editable.draft.host === host.id} disabled={busy} className={css.host}
                onClick={() => { setPanel({ status: 'ready', hosts: editable.hosts, draft: { host: host.id, cwd: '' } }) }}>
                {host.label}
              </Button>)}
            </MenuSurface>
          )}
          <label className={css.field} htmlFor={inputId}>
            <span>{t('directory')}</span>
            <Input id={inputId} data-modal-autofocus aria-label={t('directory')} value={editable.draft.cwd}
              placeholder={t('directoryHint')} disabled={busy} {...css.input === undefined ? {} : { className: css.input }}
              onChange={(event) => { setPanel({ status: 'ready', hosts: editable.hosts,
                draft: { ...editable.draft, cwd: event.target.value } }) }} />
          </label>
        </>)}
        <div className={css.actions}>
          <Button variant="outline" onClick={close}>{t('cancel')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => { void open() }}>{t('retry')}</Button>
          <Button variant="primary" disabled={panel.status !== 'ready' || panel.draft.cwd.trim() === ''
            || !panel.hosts.some(host => host.id === panel.draft.host)} onClick={() => { void confirm() }}>
            {t('confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  </>)
}
