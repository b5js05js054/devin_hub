/** Interactive checkpoint selection and confirmed file outcomes in the active IDE workspace. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRuntime, PropsLocale, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { CheckpointHistory, CheckpointImpact, CheckpointPreview, CheckpointResult, CheckpointToken } from '@deepseek-ai/dsh-api-workspace-files/types'
import css from './checkpoints.module.css'

/** Callbacks bound to one authorized workspace Session. */
export interface CheckpointInjected {
  readonly loadHistory: (signal: AbortSignal) => Promise<CheckpointHistory>
  readonly readPreview: (seq: number, signal: AbortSignal) => Promise<CheckpointPreview>
  readonly confirmRestore: (token: CheckpointToken, signal: AbortSignal) => Promise<CheckpointResult>
}
type Props = PropsRuntime<'ide.workspace.auxiliary'> & PropsLocale<'ideCheckpoints'> & InjectFace<CheckpointInjected>

function ImpactList({ files, t }: { files: readonly CheckpointImpact[]; t: Props['t'] }): ReactNode {
  return <ul className={css.list}>{files.map(file => <li key={file.path} className={css.file}>
    <code>{file.path}</code><span>{t(file.action)}</span>
    {file.currentBytes !== undefined && file.targetBytes !== undefined && <small>{t('bytes', { before: file.currentBytes, after: file.targetBytes })}</small>}
    {file.writer && <small>{t('writer', { id: file.writer })}</small>}
  </li>)}</ul>
}

function Review({ t, dirty, loadHistory, readPreview, confirmRestore }: Props): ReactNode {
  const [history, setHistory] = useState<CheckpointHistory>()
  const [preview, setPreview] = useState<CheckpointPreview>()
  const [result, setResult] = useState<CheckpointResult>()
  const [busy, setBusy] = useState<'loading' | 'applying'>()
  const [error, setError] = useState<'failure' | 'unknown'>()
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [])
  const run = async (kind: 'loading' | 'applying', perform: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(kind)
    setError(undefined)
    try { await perform(controller.signal) }
    catch (cause: unknown) {
      // A transport failure after sending confirmation can leave the write outcome unknown.
      if (!controller.signal.aborted) setError(kind === 'applying' ? 'unknown' : 'failure')
    } finally { request.current = undefined; if (!controller.signal.aborted) setBusy(undefined) }
  }
  const refresh = (): void => {
    setPreview(undefined)
    void run('loading', async signal => {
      const value = await loadHistory(signal)
      if (signal.aborted) return
      setHistory(value)
      setResult(value.lastResult)
    })
  }
  const select = (seq: number): void => {
    setPreview(undefined)
    setResult(undefined)
    void run('loading', async signal => {
      const value = await readPreview(seq, signal)
      if (!signal.aborted) setPreview(value)
    })
  }
  const confirm = (): void => {
    if (!preview?.token || dirty || request.current) return
    const token = preview.token
    setPreview(undefined)
    void run('applying', async signal => {
      const value = await confirmRestore(token, signal)
      if (!signal.aborted) setResult(value)
    })
  }
  return <details className={css.root}>
    <summary>{t('title')}</summary>
    <div className={css.content}>
      <Button size="sm" disabled={!!busy} onClick={refresh}>{t('refresh')}</Button>
      {busy && <p role="status">{t(busy)}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {!history && !busy && !error && <p>{t('idle')}</p>}
      {history && (!history.available || history.checkpoints.length === 0) && <p>{t(history.available ? 'empty' : 'unavailable')}</p>}
      <ul className={css.list}>{history?.checkpoints.map(item => <li className={css.row} key={item.seq}>
        <Button size="sm" variant="ghost" onClick={() => select(item.seq)} disabled={!!busy}>{t('previewTurn', { turn: item.turn })}</Button>
        <small>{t('counts', { count: item.files })}</small>
      </li>)}</ul>
      {preview && <section>
        <h4>{t('preview', { turn: history?.checkpoints.find(item => item.seq === preview.seq)?.turn ?? preview.seq })}</h4>
        <p>{t('scope')}</p>
        <ImpactList files={preview.files} t={t} />
        {preview.incomplete && <p role="alert">{t('incomplete')}</p>}
        {!preview.token && !preview.incomplete && <p>{t('unavailablePlan')}</p>}
        {dirty && <p>{t('dirty')}</p>}
        <div className={css.row}>
          <Button size="sm" variant="outline" onClick={() => setPreview(undefined)}>{t('cancel')}</Button>
          {preview.token && <Button size="sm" variant="primary" disabled={dirty || !!busy} onClick={confirm}>{t('confirm')}</Button>}
        </div>
      </section>}
      {result && <section>
        <h4>{t('last')}</h4>
        <p role="status">{t(result.status)}</p>
        <ImpactList files={result.files} t={t} />
      </section>}
    </div>
  </details>
}

/** Render a new local review when the visible workspace Session changes.
 * @param props - scoped IDE owner data, locale seat and callbacks.
 * @returns checkpoint selection, preview and confirm controls.
 */
export function CheckpointPanel(props: Props): ReactNode {
  return <Review key={props.sessionId} {...props} />
}
