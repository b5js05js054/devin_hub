/** Owner-selected Git proposals; editing the selection always discards its confirmation. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { GitReviewPreview, GitReviewReceipt, GitReviewRequest, IdeGitStatus } from '../../../host/types.ts'
import type { AuxiliaryProps } from '../types.ts'
import type { AuxiliaryLocaleKey } from '../locales.ts'
import css from '../Auxiliary.module.css'
import form from './review.module.css'

const labels = { stage: 'gitStage', commit: 'gitCommit', 'create-branch': 'gitCreate', 'switch-branch': 'gitSwitch' } as const
type Kind = keyof typeof labels
type Props = Pick<AuxiliaryProps, 't' | 'previewGit' | 'confirmGit' | 'cancelGit'> & {
  readonly status: IdeGitStatus
  readonly completed: (receipt: GitReviewReceipt) => void
}

function gitReviewErrorKey(error: unknown, confirming: boolean): AuxiliaryLocaleKey {
  if (error && typeof error === 'object' && 'code' in error) {
    switch (error.code) {
      case 'ide-git/review-expired': return 'gitExpired'
      case 'ide-git/review-stale': return 'gitStale'
      case 'ide-host/denied': case 'remote-access/denied': return 'gitDenied'
      case 'ide-host/too-large': return 'tooLarge'
      case 'ide-host/timeout': return confirming ? 'gitUncertain' : 'timeout'
      case 'ide-git/review-blocked': {
        const reason = 'details' in error && error.details && typeof error.details === 'object' && 'reason' in error.details ? error.details.reason : null
        if (reason === 'dirty') return 'gitDirty'
        if (reason === 'protected') return 'gitProtected'
        if (reason === 'identity') return 'gitIdentity'
        if (reason === 'configuration' || reason === 'repository') return 'gitConfig'
        return 'gitUnsafe'
      }
    }
  }
  return confirming ? 'gitUncertain' : 'gitUnavailableReview'
}

/** Render the selected operation and its Host-produced patch inside the Git panel. */
export function ReviewPanel({ t, previewGit, confirmGit, cancelGit, status, completed }: Props): ReactNode {
  const [kind, setKind] = useState<Kind>('stage')
  const [paths, setPaths] = useState<readonly string[]>([])
  const [message, setMessage] = useState('')
  const [branch, setBranch] = useState('')
  const [proposal, setProposal] = useState<GitReviewPreview>()
  const [error, setError] = useState<AuxiliaryLocaleKey>()
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController>()
  useEffect(() => () => current.current?.abort(), [])
  const usesPaths = kind === 'stage' || kind === 'commit'
  const ready = usesPaths ? paths.length > 0 && (kind === 'stage' || !!message.trim()) : !!branch.trim()
  const entries = status.entries.filter(entry => kind === 'commit' ? !entry.untracked && entry.indexStatus !== ' ' : entry.untracked || entry.worktreeStatus !== ' ')

  const act = async (mode: 'preview' | 'confirm' | 'cancel') => {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    setError(undefined)
    try {
      if (mode === 'preview') {
        const input: GitReviewRequest = kind === 'stage' ? { kind, paths } : kind === 'commit' ? { kind, paths, message } : { kind, branch }
        const value = await previewGit(input, controller.signal)
        if (!controller.signal.aborted) setProposal(value)
      } else if (proposal) {
        if (mode === 'cancel') await cancelGit(proposal.id, controller.signal)
        else {
          const receipt = await confirmGit(proposal.id, controller.signal)
          if (!controller.signal.aborted) completed(receipt)
        }
        if (!controller.signal.aborted) setProposal(undefined)
      }
    } catch (failure) {
      if (!controller.signal.aborted) { setProposal(undefined); setError(gitReviewErrorKey(failure, mode === 'confirm')) }
    } finally {
      current.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const field = (label: AuxiliaryLocaleKey, value: string) => <><dt>{t(label)}</dt><dd>{value}</dd></>
  return <section className={form.section} aria-label={t('gitChanges')}>
    <h3 className={css.heading}>{t('gitChanges')}</h3>
    {proposal ? <>
      <h4 className={css.heading}>{t('gitInspect')}</h4>
      <dl className={form.facts}>
        {field('gitOperation', t(labels[proposal.operation.kind]))}
        {field('gitWorkspace', proposal.workspace)}{field('gitFrom', proposal.branch)}{field('gitBase', proposal.head ?? t('unborn'))}
        {'branch' in proposal.operation && field('gitTarget', proposal.operation.branch)}
        {proposal.targetHead && field('gitTip', proposal.targetHead)}
        {proposal.author && field('gitAuthor', proposal.author)}
        {'message' in proposal.operation && field('gitMessage', proposal.operation.message)}
      </dl>
      {proposal.paths.length > 0 && <ul>{proposal.paths.map(path => <li key={path}>{path}</li>)}</ul>}
      {proposal.patch ? <pre className={css.patch} tabIndex={0}>{proposal.patch}</pre> : <p className={css.note}>{t('gitNoPatch')}</p>}
      <div className={css.toolbar}><Button size="sm" disabled={busy} onClick={() => { void act('confirm') }}>{t('gitAccept')}</Button>
        <Button size="sm" disabled={busy} onClick={() => { void act('cancel') }}>{t('gitDiscard')}</Button></div>
    </> : <fieldset className={form.inputs} disabled={busy}>
      <label>{t('gitOperation')}<select value={kind} onChange={event => { setKind(event.target.value as Kind); setPaths([]); setError(undefined) }}>
        {(Object.keys(labels) as Kind[]).map(key => <option key={key} value={key}>{t(labels[key])}</option>)}
      </select></label>
      {usesPaths ? <fieldset className={form.files}><legend>{t('gitSelect')}</legend>
        {entries.map(({ path }) => <label key={path}><input type="checkbox" checked={paths.includes(path)} onChange={event => {
          const checked = event.currentTarget.checked
          setPaths(old => checked ? [...old, path] : old.filter(p => p !== path))
        }} />{path}</label>)}
        {!entries.length && <span className={css.note}>{t('gitNoFiles')}</span>}
      </fieldset> : <label>{t('gitBranchName')}<input value={branch} onChange={e => setBranch(e.target.value)} /></label>}
      {kind === 'commit' && <label>{t('gitMessage')}<textarea value={message} onChange={e => setMessage(e.target.value)} rows={2} /></label>}
      <Button size="sm" disabled={busy || !ready} onClick={() => { void act('preview') }}>{t('gitPrepare')}</Button>
    </fieldset>}
    {busy && <p role="status" className={css.note}>{t(proposal ? 'gitApplying' : 'gitReading')}</p>}
    {error && <p role="alert" className={css.failure}>{t(error)}</p>}
  </section>
}
