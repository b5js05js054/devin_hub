/** Project selection, review history, and explicit project-local search. */
import { useId, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { MemoryEntry, MemoryHit, MemoryId } from '../types.ts'
import type { MemoryKey } from './locales.ts'
import css from './Panel.module.css'

/** Operations performed only in response to a reviewer's action. */
export interface MemoryActions {
  propose(workspace: WorkspaceId, text: string, source: string): Promise<MemoryEntry>
  correct(workspace: WorkspaceId, id: MemoryId, revision: number, text: string, source: string): Promise<MemoryEntry>
  approve(workspace: WorkspaceId, id: MemoryId, revision: number): Promise<MemoryEntry>
  remove(workspace: WorkspaceId, id: MemoryId, revision: number): Promise<void>
  search(workspace: WorkspaceId, query: string): Promise<MemoryHit[]>
}

type Props = Pick<PropsRuntime<'settings.section'>, 'useWorkspaces' | 'useResource'> & PropsLocale<'settings.project-memory'> & MemoryActions

function feedback(error: unknown): MemoryKey {
  if (typeof error !== 'object' || !error || !('code' in error)) return 'error'
  switch (error.code) {
    case 'project-memory/sensitive': {
      const details = 'details' in error && error.details
      return details && typeof details === 'object' && 'field' in details && details.field === 'source' ? 'sensitiveSource' : 'sensitiveText'
    }
    case 'project-memory/workspace': return 'workspace'
    case 'project-memory/owner': return 'forbidden'
    case 'project-memory/input': return 'invalid'
    case 'project-memory/stale': return 'stale'
    case 'project-memory/missing': return 'unavailable'
    default: return 'error'
  }
}

/**
 * Select an existing Workspace before editing any draft or displaying review data.
 * @param props - framework workspace, resource and locale seats plus owner operations.
 * @returns workspace picker and selected workspace's review form.
 */
export function Panel(props: Props) {
  const { t } = props
  const workspaces = props.useWorkspaces(snapshot => snapshot.items)
  const [selected, select] = useState('')
  const projectField = useId()
  const workspace = workspaces.find(row => row.workspaceId === selected)
  return <section className={css.panel} aria-label={t('title')}>
    <header><h2>{t('title')}</h2><p>{t('intro')}</p></header>
    <div className={css.field}>
      <label htmlFor={projectField}>{t('project')}</label>
      <select id={projectField} value={workspace?.workspaceId ?? ''} onChange={event => select(event.currentTarget.value)}>
        <option value="">{t('choose')}</option>
        {workspaces.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}
      </select>
    </div>
    {workspace && <Review key={workspace.workspaceId} {...props} workspace={workspace.workspaceId} />}
  </section>
}

function Review({ t, useResource, workspace, search, propose, correct, approve, remove }: Props & { workspace: WorkspaceId }) {
  const formId = useId()
  const [generation, setGeneration] = useState(0)
  const resource = useResource<'project-memory'>('dsh-resource://project-memory/' + encodeURIComponent(workspace) + '?read=' + generation)
  const [text, setText] = useState(''), [source, setSource] = useState('')
  const [editing, setEditing] = useState<MemoryEntry>(), [deleting, setDeleting] = useState<MemoryEntry>()
  const [query, setQuery] = useState(''), [hits, setHits] = useState<MemoryHit[]>()
  const [busy, setBusy] = useState(false), [error, setError] = useState<MemoryKey>()
  function clearEditor() { setText(''); setSource(''); setEditing(undefined) }
  function refresh() { setHits(undefined); setDeleting(undefined); setGeneration(value => value + 1) }
  async function act(operation: () => Promise<void>) {
    setBusy(true); setError(undefined)
    try { await operation() } catch (failure) { setError(feedback(failure)) }
    finally { setBusy(false) }
  }
  const versionLabel = (number: number) => t('version', { number })
  return <>
    <form onSubmit={event => { event.preventDefault(); if (!text.trim() || !source.trim() || busy) return
      void act(async () => {
        if (editing) await correct(workspace, editing.id, editing.revision, text, source)
        else await propose(workspace, text, source)
        clearEditor(); refresh()
      })
    }}>
      {editing && <h3>{t('correction')}</h3>}
      <label htmlFor={formId + '-text'}>{t('text')}</label>
      <textarea id={formId + '-text'} required maxLength={4000} value={text} onChange={e => setText(e.currentTarget.value)} disabled={busy} />
      <label htmlFor={formId + '-source'}>{t('source')}</label>
      <input id={formId + '-source'} required autoComplete="off" maxLength={500} value={source} onChange={e => setSource(e.currentTarget.value)} disabled={busy} />
      <small>{t('privacy')}</small>
      <div className={css.actions}><Button type="submit" variant="primary" disabled={!text.trim() || !source.trim() || busy}>{t(editing ? 'submitCorrection' : 'propose')}</Button>
        {editing && <Button disabled={busy} onClick={clearEditor}>{t('cancel')}</Button>}
      </div>
    </form>
    {error && <p role="alert">{t(error)}</p>}
    <section aria-label={t('review')}><div className={css.actions}><h3>{t('review')}</h3>
      <Button size="sm" disabled={busy} onClick={() => { clearEditor(); setError(undefined); refresh() }}>{t('refresh')}</Button></div>
      {resource.status === 'failed' ? <p role="alert">{t(feedback(resource.failure))}</p> : !resource.value ? <p role="status">{t('loading')}</p> : resource.value.length === 0 ? <p>{t('empty')}</p> : resource.value.map(entry => {
        const latest = entry.versions.at(-1)!
        return <article key={entry.id} className={css.entry}>
          <div className={css.meta}><strong>{t(latest.approved ? 'approved' : 'pending')}</strong><small>{versionLabel(latest.version)}</small></div>
          <p className={css.note}>{latest.text}</p><p className={css.source}>{latest.source}</p>
          {entry.versions.length > 1 && <details><summary>{t('history')}</summary><ol>{entry.versions.slice(0, -1).map(v => <li key={v.version}>
            <small>{versionLabel(v.version)} · {t(v.approved ? 'approved' : 'prior')}</small><p className={css.note}>{v.text}</p><p className={css.source}>{v.source}</p>
          </li>)}</ol></details>}
          <div className={css.actions}>
            {!latest.approved && <Button size="sm" variant="outline" disabled={busy} onClick={() => { void act(async () => { await approve(workspace, entry.id, entry.revision); refresh() }) }}>{t('approve')}</Button>}
            <Button size="sm" disabled={busy} onClick={() => { setDeleting(undefined); setError(undefined); setEditing(entry); setText(latest.text); setSource(latest.source) }}>{t('correct')}</Button>
            <Button size="sm" disabled={busy} onClick={() => setDeleting(entry)}>{t('remove')}</Button>
          </div>
          {deleting?.id === entry.id && <div role="group" aria-label={t('confirm')}><p>{t('confirm')}</p><div className={css.actions}>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { void act(async () => { await remove(workspace, deleting.id, deleting.revision); if (editing?.id === deleting.id) clearEditor(); refresh() }) }}>{t('removeAll')}</Button>
            <Button size="sm" disabled={busy} onClick={() => setDeleting(undefined)}>{t('cancel')}</Button>
          </div></div>}
        </article>
      })}
    </section>
    <section><form onSubmit={e => { e.preventDefault(); if (busy || !query.trim()) return
      void act(async () => setHits(await search(workspace, query)))
    }}><label htmlFor={formId + '-search'}>{t('searchLabel')}</label>
      <input id={formId + '-search'} type="search" autoComplete="off" disabled={busy} value={query} onChange={e => { setQuery(e.currentTarget.value); setHits(undefined) }} />
      <div className={css.actions}><Button type="submit" variant="outline" disabled={busy || !query.trim()}>{t('search')}</Button></div></form>
      {hits && <section aria-label={t('results')} aria-live="polite"><h3>{t('results')}</h3>
        {hits.length === 0 ? <p>{t('noResults')}</p> : hits.map(hit => <article key={hit.id} className={css.entry}>
          <small>{versionLabel(hit.version)}</small><p className={css.note}>{hit.text}</p><p className={css.source}>{hit.source}</p>
        </article>)}
      </section>}
    </section>
  </>
}
