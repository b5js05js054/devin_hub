/** IDE editor gestures and saved-file navigation share the language tab. */
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { EditPanel } from './LanguageTools/EditPanel.tsx'
import type { IdeLanguageDiagnostics, IdeLanguageLocations, IdeLanguageRange } from '../../host/types.ts'
import type { IdeLocation } from '../ide-types.ts'
import { useReadOnlyQuery } from './query.ts'
import type { AuxiliaryProps } from './types.ts'
import css from './Auxiliary.module.css'

type Operation = 'definition' | 'references' | 'diagnostics'
type LanguageResult =
  | { readonly operation: 'definition' | 'references'; readonly value: IdeLanguageLocations }
  | { readonly operation: 'diagnostics'; readonly path: string; readonly value: IdeLanguageDiagnostics }

function locationAt(path: string, range: IdeLanguageRange): IdeLocation {
  return { path, line: range.start.line + 1, column: range.start.character + 1, endLine: range.end.line + 1, endColumn: range.end.character + 1 }
}

function labelAt(path: string, range: IdeLanguageRange): string {
  return `${path}:${range.start.line + 1}:${range.start.character + 1}`
}

/** Render saved-file language tools and navigable results.
 * @param props - owner path/cursor and session-bound query callbacks.
 * @returns explicit operations, honest empty states and provider failures.
 */
export function LanguageTools(props: AuxiliaryProps): ReactNode {
  const { t, path, cursor, dirty, openLocation } = props
  const identity = JSON.stringify([props.sessionId, path, cursor?.line, cursor?.column, dirty])
  const query = useReadOnlyQuery<LanguageResult>(identity)
  const disabled = path === undefined || dirty || query.state.kind === 'loading'
  const run = (operation: Operation): void => {
    if (path === undefined || dirty) return
    if (operation === 'diagnostics') {
      void query.run(async signal => ({ operation, path, value: await props.readDiagnostics(path, signal) }))
    } else if (cursor !== undefined) {
      const position = { line: cursor.line - 1, character: cursor.column - 1 }
      void query.run(async signal => ({ operation, value: await (operation === 'definition' ? props.findDefinition : props.findReferences)(path, position, signal) }))
    }
  }
  const result = query.state.kind === 'ready' ? query.state.value : undefined
  return <>
    {props.languageEditor && <EditPanel key={JSON.stringify([props.sessionId, props.languageEditor.root, path])} {...props} />}
    <div className={css.toolbar}>
      {(['definition', 'references', 'diagnostics'] as const).map(operation => <Button key={operation} size="sm"
        onClick={() => { run(operation) }} disabled={disabled || (operation !== 'diagnostics' && cursor === undefined)}>{t(operation)}</Button>)}
      {query.state.kind === 'loading' ? <Button size="sm" onClick={query.cancel}>{t('cancel')}</Button> : null}
    </div>
    <div className={css.content} aria-busy={query.state.kind === 'loading'}>
      <p className={css.note}>{t('savedOnly')}</p>
      {path !== undefined ? <p className={css.source}>{cursor === undefined ? path : `${path}:${cursor.line}:${cursor.column}`}</p> : null}
      {path === undefined ? <p className={css.note}>{t('noFile')}</p> : dirty ? <p className={css.note}>{t('dirty')}</p>
        : cursor === undefined ? <p className={css.note}>{t('noCursor')}</p> : null}
      {query.state.kind === 'idle' && path !== undefined && !dirty ? <p className={css.note}>{t('languageIdle')}</p> : null}
      {query.state.kind === 'loading' ? <p role="status" className={css.note}>{t('loading')}</p> : null}
      {query.state.kind === 'failed' ? <p role="alert" className={css.failure}>{t(query.state.error)}</p> : null}
      {result !== undefined ? <section aria-label={t(result.operation)} className={css.group}>
        <h3 className={css.heading}>{t(result.operation)}</h3>
        {result.operation === 'diagnostics' ? <>
          {result.value.diagnostics.length === 0 && !result.value.truncated ? <p className={css.note}>{t('noDiagnostics')}</p> : null}
          <ul className={css.list}>{[...new Map(result.value.diagnostics.map(item => [JSON.stringify(item), item])).entries()].map(([key, item]) => <li key={key}>
            <button type="button" className={css.result} aria-label={t('openFile', { path: labelAt(result.path, item.range) })}
              onClick={() => { openLocation(locationAt(result.path, item.range)) }}>
              <span className={css.resultHeader}><span className={css.severity} data-severity={item.severity}>{t(item.severity)}</span>
                <span className={css.source}>{labelAt(result.path, item.range)}</span>
                {item.source !== undefined ? <span>{item.source}</span> : null}{item.code !== undefined ? <span>{item.code}</span> : null}</span>
              <span className={css.message}>{item.message}</span>
            </button>
          </li>)}</ul>
        </> : <>
          {result.value.locations.length === 0 && !result.value.truncated ? <p className={css.note}>{t(result.operation === 'definition' ? 'noDefinition' : 'noReferences')}</p> : null}
          <ul className={css.list}>{[...new Map(result.value.locations.map(item => [JSON.stringify([item.absolutePath, item.range]), item])).entries()].map(([key, item]) => <li key={key}>
            <button type="button" className={css.path} aria-label={t('openFile', { path: labelAt(item.absolutePath, item.range) })}
              onClick={() => { openLocation(locationAt(item.absolutePath, item.range)) }}>{labelAt(item.absolutePath, item.range)}</button>
          </li>)}</ul>
        </>}
        {result.value.truncated ? <p className={css.note}>{t('languageTruncated')}</p> : null}
      </section> : null}
    </div>
  </>
}
