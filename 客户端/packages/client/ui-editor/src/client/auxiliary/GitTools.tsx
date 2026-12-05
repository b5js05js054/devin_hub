/** Real workspace Git status and safe text diff preview. */
import { useState, type ReactNode } from 'react'
import { ReviewPanel } from './GitTools/ReviewPanel.tsx'
import type { GitReviewReceipt } from '../../host/types.ts'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { IdeGitDiff, IdeGitStatus } from '../../host/types.ts'
import { useReadOnlyQuery } from './query.ts'
import type { AuxiliaryProps } from './types.ts'
import css from './Auxiliary.module.css'

/** Render explicit read-only Git operations.
 * @param props - framework-derived source data and injected queries.
 * @returns status groups and a literal preformatted patch.
 */
export function GitTools(props: AuxiliaryProps): ReactNode {
  const { t, readGitStatus, readGitDiff, openLocation } = props
  const identity = JSON.stringify([props.sessionId, props.path])
  const status = useReadOnlyQuery<IdeGitStatus>(identity)
  const diff = useReadOnlyQuery<IdeGitDiff>(identity)
  const [receipt, setReceipt] = useState<{ session: AuxiliaryProps['sessionId']; result: GitReviewReceipt }>()
  const refresh = (): void => {
    diff.cancel()
    void status.run(readGitStatus)
  }
  return <>
    <div className={css.toolbar}>
      {status.state.kind === 'ready' ? <span className={css.branch}>{status.state.value.detached ? t('detached') : status.state.value.branch ?? t('unborn')}</span> : null}
      <Button size="sm" onClick={refresh} disabled={status.state.kind === 'loading'}>{t('refreshGit')}</Button>
      {status.state.kind === 'loading' ? <Button size="sm" onClick={status.cancel}>{t('cancel')}</Button> : null}
    </div>
    <div className={css.content} aria-busy={status.state.kind === 'loading'}>
      {status.state.kind === 'idle' ? <p className={css.note}>{t('gitIdle')}</p> : null}
      {status.state.kind === 'loading' ? <p role="status" className={css.note}>{t('loading')}</p> : null}
      {status.state.kind === 'failed' ? <p role="alert" className={css.failure}>{t(status.state.error)}</p> : null}
      {status.state.kind === 'ready' ? <>
        {status.state.value.entries.length === 0 && !status.state.value.truncated ? <p className={css.note}>{t('clean')}</p> : null}
        {(['staged', 'unstaged', 'untracked'] as const).map((group) => {
          if (status.state.kind !== 'ready') return null
          const entries = status.state.value.entries.filter(entry => group === 'untracked' ? entry.untracked
            : !entry.untracked && (group === 'staged' ? entry.indexStatus !== ' ' : entry.worktreeStatus !== ' '))
          const label = t(group, { count: entries.length })
          return <section key={group} aria-label={label} className={css.group}>
            <h3 className={css.heading}>{label}</h3>
            <ul className={css.list}>{entries.map(entry => <li key={entry.path} className={css.row}>
              <span className={css.status}>{group === 'staged' ? entry.indexStatus : entry.worktreeStatus}</span>
              <button type="button" className={css.path} aria-label={t('openFile', { path: entry.path })}
                onClick={() => { openLocation({ path: entry.path, line: 1, column: 1 }) }}>{entry.path}</button>
              {!entry.untracked ? <Button size="sm" aria-label={t('viewDiff', { path: entry.path })}
                onClick={() => { void diff.run(signal => readGitDiff(entry.path, group === 'staged', signal)) }}>{t('diff')}</Button> : null}
            </li>)}</ul>
            {group === 'untracked' && entries.length > 0 ? <p className={css.note}>{t('untrackedNote')}</p> : null}
          </section>
        })}
        {status.state.value.truncated ? <p className={css.note}>{t('gitTruncated')}</p> : null}
        <ReviewPanel key={identity} t={t} status={status.state.value} previewGit={props.previewGit} confirmGit={props.confirmGit}
          cancelGit={props.cancelGit} completed={value => { setReceipt({ session: props.sessionId, result: value }); refresh() }} />
      </> : null}
      {receipt && receipt.session === props.sessionId && <p role="status" className={css.note}>{t('gitCompleted')} {receipt.result.commit}</p>}
      {diff.state.kind === 'loading' ? <div className={css.toolbar} role="status"><span>{t('loading')}</span><Button size="sm" onClick={diff.cancel}>{t('cancel')}</Button></div> : null}
      {diff.state.kind === 'failed' ? <p role="alert" className={css.failure}>{t(diff.state.error)}</p> : null}
      {diff.state.kind === 'ready' ? <section className={css.group} aria-label={t(diff.state.value.staged ? 'stagedDiff' : 'unstagedDiff', { path: diff.state.value.path })}>
        <h3 className={css.heading}>{t(diff.state.value.staged ? 'stagedDiff' : 'unstagedDiff', { path: diff.state.value.path })}</h3>
        {diff.state.value.kind === 'binary' ? <p className={css.note}>{t('binaryPatch')}</p>
          : diff.state.value.patch.length === 0 ? <p className={css.note}>{t('emptyPatch')}</p>
            : <pre className={css.patch} tabIndex={0}>{diff.state.value.patch}</pre>}
      </section> : null}
    </div>
  </>
}
