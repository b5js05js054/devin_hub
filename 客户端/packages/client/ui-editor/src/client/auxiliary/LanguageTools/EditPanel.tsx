/** Explicit editor commands with a per-file preview and an atomic draft commit. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { IdeEditBuffer, IdeEditOperation, IdeEditResult } from '../../../host/language-edit/types.ts'
import type { AuxiliaryProps } from '../types.ts'
import { auxiliaryErrorKey } from '../errors.ts'
import type { AuxiliaryLocaleKey } from '../locales.ts'
import { captureBuffers, makeTransaction, staleDraft, type LanguageEditorOwner } from './drafts.ts'
import css from '../Auxiliary.module.css'
import styles from './edit.module.css'

type Review = { result: IdeEditResult; buffers: IdeEditBuffer[]; owner: LanguageEditorOwner; selected: number }
type State = { kind: 'idle' | 'loading' | 'checking' | 'applied' } | { kind: 'failed'; key: AuxiliaryLocaleKey } | { kind: 'review'; review: Review }

function errorKey(error: unknown): AuxiliaryLocaleKey {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  if (code === 'ide-language/unsupported') return 'editUnsupported'
  if (code === 'ide-language/conflict' || code === 'workspace-file/stale-version' || code === 'workspace-file/not-found') return 'editConflict'
  return auxiliaryErrorKey(error)
}

/** Review language-server edits for the active Monaco document.
 * @param props - Session-scoped editor buffers, cursor and remote operations.
 * @returns the edit controls, per-file preview and confirmation result.
 */
export function EditPanel(props: AuxiliaryProps): ReactNode {
  const { path, cursor, t, languageEditor: owner, requestLanguageEdit, languageDiskVersion } = props
  const [name, setName] = useState('')
  const files = owner?.files
  // The store increments editRevision even when undo takes a buffer back to the same text.
  const revisions = useMemo(() => Object.values(files ?? {}).map(file =>
    [file.path, file.editRevision, file.version, file.diskVersion, file.status, file.saving, file.error]), [files])
  const identity = JSON.stringify([cursor?.line, cursor?.column, revisions])
  const [observed, setObserved] = useState(identity)
  const [state, setState] = useState<State>({kind: 'idle'})
  if (observed !== identity) {
    setObserved(identity)
    if (state.kind === 'loading' || state.kind === 'checking' || state.kind === 'review') {
      setState({kind:'failed', key:'editMoved'})
    }
  }
  const lifetime = useRef<AbortController>()
  const field = useId()
  useEffect(() => () => { lifetime.current?.abort() }, [identity])
  if (!owner || !path) return null
  const file = owner.files[path]
  const busy = state.kind === 'loading' || state.kind === 'checking'
  const disabled = !cursor || !file || file.status !== 'ready' || !!file.image || !!file.error || !!file.saving || busy
  const cancel = (): void => { lifetime.current?.abort(); setState({kind:'idle'}) }
  const start = (): AbortController => { lifetime.current?.abort(); const controller = new AbortController(); lifetime.current = controller; return controller }
  const request = async (kind: IdeEditOperation['kind']): Promise<void> => {
    if (disabled || !cursor) return
    const controller = start()
    setState({kind:'loading'})
    try {
      const buffers = captureBuffers(owner, path)
      const position = { line: cursor.line - 1, character: cursor.column - 1 }
      const selection = owner.selection()
      const range = selection?.kind === 'selected' && selection.path === path ? {
        start: {line:selection.startLine - 1, character:selection.startColumn - 1}, end:{line:selection.endLine - 1, character:selection.endColumn - 1},
      } : {start:position, end:position}
      if (kind === 'codeActions' && selection?.kind === 'too-large' && selection.path === path) {
        setState({kind:'failed', key:'tooLarge'}); return
      }
      const operation: IdeEditOperation = kind === 'codeActions' ? {kind, range} : kind === 'rename' ? {kind, position, newName:name} : {kind, position}
      const result = await requestLanguageEdit({path, documents:buffers, operation}, controller.signal)
      if (!controller.signal.aborted) setState({kind:'review', review:{result, buffers, owner, selected:0}})
    } catch (error) { if (!controller.signal.aborted) setState({kind:'failed', key:errorKey(error)}) }
  }
  const confirm = async (review: Review): Promise<void> => {
    const choice = review.result.choices[review.selected]
    if (!choice) return
    const controller = start()
    setState({kind:'checking'})
    try {
      const transaction = makeTransaction(review.owner, path, review.buffers, review.result, choice)
      const versions = new Map([...transaction.guards, ...transaction.files].map(doc => [doc.path, doc.version]))
      await Promise.all([...versions].map(async ([target, version]) => {
        if (await languageDiskVersion(target, controller.signal) !== version) staleDraft()
      }))
      if (controller.signal.aborted) return
      owner.apply(transaction)
      setState({kind:'applied'})
    } catch (error) { if (!controller.signal.aborted) setState({kind:'failed', key:errorKey(error)}) }
  }
  const review = state.kind === 'review' ? state.review : undefined
  const choice = review?.result.choices[review.selected]
  return <section className={styles.editor} aria-label={t('language')}>
    <div className={css.toolbar}>
      <Button size="sm" disabled={disabled} onClick={() => void request('completion')}>{t('editCompletion')}</Button>
      <Button size="sm" disabled={disabled} onClick={() => void request('codeActions')}>{t('editActions')}</Button>
      <form className={styles.rename} onSubmit={event => { event.preventDefault(); if (name.trim()) void request('rename') }}>
        <label htmlFor={field} className={styles.label}>{t('editName')}</label>
        <input id={field} className={styles.input} value={name} onChange={event => { if (state.kind !== 'idle') cancel(); setName(event.target.value) }} spellCheck={false} autoComplete="off" />
        <Button type="submit" size="sm" disabled={disabled || !name.trim()}>{t('editRename')}</Button>
      </form>
    </div>
    <div className={css.content} aria-busy={busy}>
      {state.kind === 'idle' && <p className={css.note}>{t('editBuffer')}</p>}
      {busy && <div className={css.row}><span role="status">{t(state.kind === 'loading' ? 'loading' : 'editApplying')}</span><Button size="sm" onClick={cancel}>{t('cancel')}</Button></div>}
      {state.kind === 'failed' && <p role="alert" className={css.failure}>{t(state.key)}</p>}
      {state.kind === 'applied' && <p role="status">{t('editApplied')}</p>}
      {review && <>
        {review.result.incomplete && <p className={css.note}>{t('editIncomplete')}</p>}
        {review.result.choices.length === 0 && <p role="status">{t('editNone')}</p>}
        {review.result.choices.length > 1 && <label className={styles.choices}>{t('editChoose')}
          <select className={styles.input} value={review.selected} onChange={event => setState({kind:'review',review:{...review,selected:Number(event.target.value)}})}>
            {review.result.choices.map((item, index) => <option key={index} value={index}>{item.title}</option>)}
          </select>
        </label>}
        {choice && <section aria-label={t('editPreview')}>
          <h3 className={css.heading}>{choice.title} · {t('editChanges',{count:choice.files.length})}</h3>
          {choice.files.map(changed => {
            const text = review.result.documents.find(doc => doc.path === changed.path)!.text
            return <section className={styles.diff} key={changed.path}><h4 className={css.source}>{changed.path}</h4>
              {changed.edits.map((edit, index) => <div className={styles.change} key={index}>
                <span className={styles.line}>{edit.range.start.line+1}:{edit.range.start.character+1}</span>
                <del aria-label={t('editBefore')}>{text.slice(edit.start,edit.end)}</del><ins aria-label={t('editAfter')}>{edit.newText}</ins>
              </div>)}
            </section>
          })}
          <div className={css.toolbar}><Button size="sm" variant="primary" onClick={() => void confirm(review)}>{t('editConfirm')}</Button>
            <Button size="sm" onClick={cancel}>{t('editDismiss')}</Button></div>
        </section>}
      </>}
    </div>
  </section>
}
