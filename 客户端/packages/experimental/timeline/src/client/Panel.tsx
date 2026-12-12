/** Timeline sidebar reader of the published whole-value Session projection. */
import { useState } from 'react'
import { Pill } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { TimelineTask } from '../types.ts'
import css from './views.module.css'

/** Localized Timeline labels and reporting units. */
export const en = { title: 'Timeline', tasks: 'Task tree', reports: 'Reports', empty: 'Nothing recorded yet',
  loading: 'Loading Timeline…', period: 'Reporting interval', all: 'All intervals', interval: '{ms} ms', pending: 'Pending report', incomplete: 'Incomplete',
  progress: 'Progress', uncertainties: 'Uncertainties', userActions: 'User actions', cost: 'Reports can use additional model tokens.',
  'status.pending': 'Pending', 'status.active': 'In progress', 'status.paused': 'Paused', 'status.blocked': 'Blocked', 'status.done': 'Done', 'status.retired': 'Retired' }
/** Simplified Chinese labels. */
export const zh: Record<keyof typeof en, string> = { title: 'Timeline', tasks: '任务树', reports: '报告', empty: '暂无记录',
  loading: '正在加载 Timeline…', period: '报告周期', all: '所有周期', interval: '{ms} 毫秒', pending: '待处理报告', incomplete: '未完成',
  progress: '进度', uncertainties: '不确定项', userActions: '用户操作', cost: '报告可能产生额外模型 Token 费用。',
  'status.pending': '待开始', 'status.active': '进行中', 'status.paused': '已暂停', 'status.blocked': '受阻', 'status.done': '已完成', 'status.retired': '已撤回' }
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { timeline: keyof typeof en } }

/**
 * Browse all task branches and saved intervals without issuing a model request.
 * @param props - Session projection and localized labels.
 * @returns task hierarchy, explicit loading/empty states, or report browser.
 */
export function TimelinePanel({ useProjection, t }: PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'timeline'>) {
  const view = useProjection('timeline')
  const [page, setPage] = useState<'tasks' | 'reports'>('tasks')
  const [period, setPeriod] = useState<number | null>(null)
  if (view === undefined) return <p role="status">{t('loading')}</p>
  const periods = [...new Set([...view.reports, ...view.pendingReports].map(report => report.intervalMs))].sort((a, b) => a - b)
  const renderTasks = (tasks: readonly TimelineTask[], parent: string | null) => <ul className={css.tree}>
    {tasks.filter(task => task.parent === parent).map(task => <li key={task.id}>
      <details open><summary>{task.title} · {t(`status.${task.status}`)}</summary>
        <p>{task.description}</p><p>{task.note}</p><p>{task.details}</p>
        <progress aria-label={t('progress')} value={task.done[0]} max={task.done[1]} />
        {task.history.map((revision, index) => <p key={index}>{new Date(revision.at).toLocaleString()} · {revision.note} · {revision.details}</p>)}
      </details>
      {tasks.some(child => child.parent === task.id) ? renderTasks(tasks, task.id) : null}
    </li>)}
  </ul>
  return <section className={css.panel} aria-label={t('title')}>
    <nav className={css.controls} aria-label={t('title')}>
      <Pill active={page === 'tasks'} aria-pressed={page === 'tasks'} onClick={() => { setPage('tasks') }}>{t('tasks')}</Pill>
      <Pill active={page === 'reports'} aria-pressed={page === 'reports'} onClick={() => { setPage('reports') }}>{t('reports')}</Pill>
    </nav>
    {page === 'tasks' ? view.trees.length === 0 ? <p>{t('empty')}</p> : view.trees.map(tree => <article key={tree.id}>
      <h2>{tree.title}</h2><p>{tree.description}</p>
      <progress aria-label={t('progress')} value={tree.progress} max={1} />
      {renderTasks(tree.tasks, null)}
    </article>) : <>
      <div className={css.controls} aria-label={t('period')}>
        <Pill active={period === null} onClick={() => { setPeriod(null) }}>{t('all')}</Pill>
        {periods.map(ms => <Pill key={ms} active={period === ms} aria-pressed={period === ms} onClick={() => { setPeriod(ms) }}>{t('interval', { ms })}</Pill>)}
      </div>
      {view.pendingReports.filter(report => period === null || report.intervalMs === period).map(report => <p key={report.id} role="status">{t('pending')} · {new Date(report.end).toLocaleString()}</p>)}
      {view.reports.length === 0 ? <p>{t('empty')}</p> : view.reports.filter(report => period === null || report.intervalMs === period).map(report => <article key={report.id}>
        <h3>{new Date(report.start).toLocaleString()} – {new Date(report.end).toLocaleString()}</h3>
        {report.summary === null ? <p role="status">{t('incomplete')}</p> : <>
          <h4>{t('progress')}</h4><ul>{report.summary.progress.map(text => <li key={text}>{text}</li>)}</ul>
          <h4>{t('uncertainties')}</h4><ul>{report.summary.uncertainties.map(text => <li key={text}>{text}</li>)}</ul>
          <h4>{t('userActions')}</h4><ul>{report.summary.userActions.map(text => <li key={text}>{text}</li>)}</ul>
        </>}
      </article>)}
    </>}
    <p className={css.notice}>{t('cost')}</p>
  </section>
}
