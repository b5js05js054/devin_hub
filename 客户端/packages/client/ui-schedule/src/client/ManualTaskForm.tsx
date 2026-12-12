/** Explicit human-authored automation creation. No Session opens until the task becomes due. */
import { useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { ScheduleCatalogEntry, ScheduleManualCreateRequest, ScheduleTarget } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { TaskMenu } from './TaskMenu.tsx'
import css from './ManualTaskForm.module.css'

/** Plain choices captured from framework snapshots. */
export interface TaskDestinationChoices {
  readonly workspaces: readonly { readonly id: WorkspaceId; readonly title: string }[]
  readonly sessions: readonly { readonly id: SessionId; readonly title: string }[]
}
/** Creation callback injected from the task service adapter. */
export interface ManualTaskInjected {
  readonly onCreate?: (request: ScheduleManualCreateRequest) => Promise<RemoteResult<ScheduleCatalogEntry>>
}
type Props = PropsLocale<'schedule.manager'> & TaskDestinationChoices & {
  onCreate: NonNullable<ManualTaskInjected['onCreate']>
  onClose: () => void
}

/** Controlled destination picker using the shared menu primitive.
 * @param props - Destination, choices, localized labels and mutation callback.
 * @returns Destination and Workspace or existing-Session controls.
 */
export function TaskDestinationPicker({ value, onChange, workspaces, sessions, t }: TaskDestinationChoices & PropsLocale<'schedule.manager'> & {
  value: ScheduleTarget
  onChange: (value: ScheduleTarget) => void
}) {
  const [menu, setMenu] = useState<'mode' | 'workspace' | 'session'>()
  const modes = ['new_once', 'new', 'session'] as const
  return <div className={css.destination}>
    <TaskMenu open={menu === 'mode'} onClose={() => { setMenu(undefined) }}
      items={modes.map(id => ({ id, label: t(id === 'session' ? 'target.session' : id === 'new' ? 'target.new' : 'target.new_once'), disabled: id === 'session' ? sessions.length === 0 : workspaces.length === 0 }))}
      onSelect={(id) => {
        setMenu(undefined)
        if (id === 'session') { const session = sessions[0]; if (session !== undefined) onChange({ kind: 'session', sessionId: session.id }) }
        else { const workspace = workspaces[0]; if (workspace !== undefined && (id === 'new' || id === 'new_once')) onChange({ kind: id, workspaceId: workspace.id }) }
      }} anchor={<Button variant="outline" aria-label={t('target.label')} onClick={() => { setMenu('mode') }}>{t(value.kind === 'session' ? 'target.session' : value.kind === 'new' ? 'target.new' : 'target.new_once')}</Button>} />
    {value.kind === 'session' ? <TaskMenu open={menu === 'session'} onClose={() => { setMenu(undefined) }}
      items={sessions.map(session => ({ id: session.id, label: session.title }))}
      onSelect={(id) => { const session = sessions.find(item => item.id === id); if (session !== undefined) onChange({ kind: 'session', sessionId: session.id }); setMenu(undefined) }}
      anchor={<Button variant="outline" aria-label={t('target.session')} onClick={() => { setMenu('session') }}>{sessions.find(item => item.id === value.sessionId)?.title ?? value.sessionId}</Button>} />
      : <TaskMenu open={menu === 'workspace'} onClose={() => { setMenu(undefined) }}
        items={workspaces.map(workspace => ({ id: workspace.id, label: workspace.title }))}
        onSelect={(id) => {
          const workspace = workspaces.find(item => item.id === id)
          if (workspace !== undefined) onChange({ kind: value.kind, workspaceId: workspace.id })
          setMenu(undefined)
        }}
        anchor={<Button variant="outline" aria-label={t('target.workspace')} onClick={() => { setMenu('workspace') }}>{workspaces.find(item => item.id === value.workspaceId)?.title ?? t('target.workspace')}</Button>} />}
  </div>
}

/** Create a task on explicit submission; failures retain the draft and never retry the write.
 * @param props - Labels, immutable choices, and creation callback.
 * @returns A form submitting the existing timing selectors.
 */
export function ManualTaskForm({ t, workspaces, sessions, onCreate, onClose }: Props) {
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [seconds, setSeconds] = useState('3600')
  const [repeat, setRepeat] = useState(false)
  const [target, setTarget] = useState<ScheduleTarget>(() => workspaces[0] === undefined
    ? { kind: 'session', sessionId: sessions[0]?.id ?? '' as SessionId } : { kind: 'new_once', workspaceId: workspaces[0].id })
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState(false)
  return <form className={css.form} aria-label={t('manual.title')} onSubmit={(event) => {
    event.preventDefault()
    if (pending) return
    setPending(true); setFailure(false)
    const timing = repeat ? { every_seconds: Number(seconds) } : { after_seconds: Number(seconds) }
    void onCreate({ title, prompt, target, ...timing }).then((result) => {
      if (result.ok) onClose(); else setFailure(true)
    }).catch((_error: unknown) => { setFailure(true) }).finally(() => { setPending(false) })
  }}>
    <h2>{t('manual.title')}</h2>
    <label>{t('detail.name')}<Input required maxLength={120} value={title} onChange={(event) => { setTitle(event.target.value) }} /></label>
    <label>{t('detail.instruction')}<textarea required value={prompt} onChange={(event) => { setPrompt(event.target.value) }} /></label>
    <label>{t('manual.seconds')}<Input type="number" min={repeat ? 60 : 1} step={1} required value={seconds} onChange={(event) => { setSeconds(event.target.value) }} /></label>
    <label><input type="checkbox" checked={repeat} onChange={(event) => { setRepeat(event.target.checked) }} />{t('manual.repeat')}</label>
    <TaskDestinationPicker value={target} onChange={setTarget} workspaces={workspaces} sessions={sessions} t={t} />
    <p>{t('manual.cost')}</p>
    {failure && <p role="alert">{t('manual.failed')}</p>}
    <div className={css.actions}><Button type="button" disabled={pending} onClick={onClose}>{t('rule.cancel')}</Button>
      <Button type="submit" variant="primary" disabled={pending || (workspaces.length === 0 && sessions.length === 0)}>{t(pending ? 'rule.saving' : 'manual.create')}</Button></div>
  </form>
}
