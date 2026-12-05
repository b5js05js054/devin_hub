/** Workspace usage and exact-message dialogs. Both release their requests on close. */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionUsageRequest, SessionUsageValue } from '@deepseek-ai/dsh-api-session-controller/types'
import type { WorkspaceBrowserProps, WorkspaceSessionInsights } from '../contract/slots.ts'
import type { SearchResultNode } from '../tree.ts'
import css from './SessionInsights.module.css'

type Translate = WorkspaceBrowserProps['t']
const dimensions = ['project', 'model', 'expert', 'day'] as const

/** Display one scoped report from reported model usage.
 * @param props - selected session, report reader, locale and dismissal.
 * @returns the usage dialog with measured subtotals and missing-data counts.
 */
export function UsageDialog({ sessionId, usageReport, t, onClose }: Pick<WorkspaceSessionInsights, 'usageReport'> & Pick<WorkspaceBrowserProps, 't'> & {
  sessionId: SessionUsageRequest['sessionId']; onClose: () => void
}) {
  const [groupBy, setGroup] = useState<SessionUsageRequest['groupBy']>('project')
  const [scope, setScope] = useState<NonNullable<SessionUsageRequest['scope']>>('workspace')
  const [report, setReport] = useState<SessionUsageValue | 'error'>()
  useEffect(() => {
    const controller = new AbortController()
    setReport(undefined)
    void usageReport({ sessionId, groupBy, scope }, controller.signal).then(value => {
      if (!controller.signal.aborted) setReport(value)
    }, () => { if (!controller.signal.aborted) setReport('error') })
    return () => controller.abort()
  }, [sessionId, groupBy, scope, usageReport])
  const known = typeof report === 'object' ? report.rows.flatMap(row => row.knownTokens === null ? [] : [row.knownTokens]) : []
  return <Modal open title={t('usage.title')} closeLabel={t('close')} onClose={onClose} className={clsx(css.dialog)} contentClassName={clsx(css.content)}>
    <div className={css.controls}>
      <label>{t('usage.scope')}<select value={scope} onChange={e => setScope(e.target.value === 'workspace' ? 'workspace' : 'all-projects')}>
        <option value="workspace">{t('usage.workspace')}</option><option value="all-projects">{t('usage.all')}</option>
      </select></label>
      <label>{t('usage.by')}<select value={groupBy} onChange={e => { const value = dimensions.find(key => key === e.target.value); if (value) setGroup(value) }}>
        {dimensions.map(key => <option key={key} value={key}>{t(`usage.${key}`)}</option>)}
      </select></label>
    </div>
    {report === undefined ? <p role="status">{t('insights.loading')}</p> : report === 'error' ? <p role="alert">{t('insights.failed')}</p> : <>
      <div className={css.totals}><span>{t('usage.total')}<strong>{known.length ? known.reduce((a, b) => a + b, 0).toLocaleString() : t('usage.unknown')}</strong></span>
        <span>{t('usage.sessions', { n: report.sessionCount })}</span></div>
      {report.rows.length === 0 && <p>{t('usage.none')}</p>}
      <ul className={css.groups}>{report.rows.map(row => <li key={row.label === null ? 'unknown' : 'group:' + row.label} className={css.group}>
        <h3>{row.label ?? t('usage.unknown')}</h3>
        <dl className={css.metrics}>{[
          [t('usage.tokens'), row.knownTokens?.toLocaleString()], [t('usage.measured'), row.reportedTurns],
          [t('usage.missing'), row.unknownTurns], [t('usage.estimate'), row.estimatedUsd === null ? null : String(row.estimatedUsd)],
          [t('usage.unpriced'), row.unpricedTurns],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? t('usage.unknown')}</dd></div>)}</dl>
        {row.estimatesByVersion.length > 0 && <details><summary>{t('usage.versions')}</summary>
          <dl className={css.metrics}>{row.estimatesByVersion.map(rate => <div key={JSON.stringify([rate.provider, rate.model, rate.effectiveFrom])}>
            <dt>{rate.provider}/{rate.model} · {rate.version}</dt><dd>{t('usage.estimate')} {String(rate.estimatedUsd)}</dd>
          </div>)}</dl></details>}
      </li>)}</ul>
      <p><strong>{t('usage.bill')}</strong><br /><span className={css.note}>{t('usage.billReason')}</span></p>
    </>}
  </Modal>
}

/** Read the selected event afresh and display only its visible text blocks.
 * @param props - durable position, session title, read callback and dismissal.
 * @returns the addressed message or an unavailable notice.
 */
export function MessageDialog({ target, readMatch, t, onClose }: Pick<WorkspaceSessionInsights, 'readMatch'> & {
  target: Pick<SearchResultNode, 'id' | 'title'> & Required<Pick<SearchResultNode, 'seq' | 'role'>> & { anchor?: SearchResultNode['id'] }; t: Translate; onClose: () => void
}) {
  const [body, setBody] = useState<{ text: string } | 'error'>()
  useEffect(() => {
    const controller = new AbortController()
    void readMatch({ targetId: target.id, seq: target.seq, ...target.anchor === undefined ? {} : { sessionId: target.anchor } }, controller.signal).then(text => {
      if (!controller.signal.aborted) setBody({ text })
    }, () => { if (!controller.signal.aborted) setBody('error') })
    return () => controller.abort()
  }, [target.id, target.seq, target.anchor, readMatch])
  return <Modal open title={t('search.match')} closeLabel={t('close')} onClose={onClose} className={clsx(css.dialog)} contentClassName={clsx(css.content)}>
    <strong>{target.title}</strong><p className={css.note}>{t('search.position', { role: t(`search.${target.role}`), seq: target.seq })}</p>
    {body === undefined ? <p role="status">{t('insights.loading')}</p> : body === 'error' ? <p role="alert">{t('insights.failed')}</p> : <p className={css.message}>{body.text}</p>}
  </Modal>
}
