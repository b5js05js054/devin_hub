/** Statistics presentation receives event-derived data and commands through registered props only. */
import { Fragment, useState } from 'react'
import type { ConvViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { StatsMetrics, StatsSnapshot } from './stats-contract.ts'
import css from './stats.module.css'

/** Private statistics source and paging commands captured by the registration. */
export interface StatsViewInjected {
  readonly hooks: { readonly stats: ObservableSnapshot<StatsSnapshot> }
  readonly loadOlder: () => Promise<void>
  readonly retry: () => void
}

/** Derived runtime, locale and injected shares. */
export type StatsViewProps = ConvViewProps & PropsLocale<'stats'> & InjectFace<StatsViewInjected>

const COLUMNS = [
  ['context', 'column.context', 'number'], ['output', 'column.output', 'number'],
  ['cacheHit', 'column.cache', 'percent'], ['ttft', 'column.ttft', 'duration'],
  ['model', 'column.model', 'duration'], ['tool', 'column.tool', 'duration'],
  ['tps', 'column.tps', 'speed'], ['wall', 'column.time', 'duration'],
] as const

function values(metrics: StatsMetrics, t: StatsViewProps['t']) {
  return COLUMNS.map(([key, label, format]) => {
    const value = metrics[key]
    const display = value === null ? t('format.unknown') : t(`format.${format}`, {
      value: format === 'percent' ? (value * 100).toFixed(1) : format === 'speed' ? value.toFixed(1) : Math.round(value),
    })
    return <td key={key} data-label={t(label)}>{display}</td>
  })
}

/** @param props - framework-derived props; the component owns only row disclosure and request feedback. @returns the statistics table. */
export function StatsView({ useStats, useSession, loadOlder, retry, t }: StatsViewProps) {
  const { turns } = useStats(snapshot => snapshot)
  const session = useSession(snapshot => snapshot)
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())
  const [page, setPage] = useState<'idle' | 'loading' | 'failed'>('idle')
  const toggle = (turn: number): void => {
    setExpanded(previous => { const next = new Set(previous); if (!next.delete(turn)) next.add(turn); return next })
  }
  const earlier = async (): Promise<void> => {
    if (page === 'loading') return
    setPage('loading')
    try { await loadOlder(); setPage('idle') } catch (error) {
      // Session owns failure details; the view keeps a localized explicit retry gesture.
      console.error('Statistics history request failed:', error)
      setPage('failed')
    }
  }
  if (session.openState === 'error') return <div role="alert" className={css.notice}><button type="button" onClick={retry}>{t('loadOlder.failed')}</button></div>
  if (session.openState === 'cold' || session.openState === 'loading') return <div role="status" className={css.notice}>{t('loading')}</div>
  return (
    <section className={css.root} aria-label={t('view.stats')}>
      {session.hasMore && <button type="button" className={css.earlier} disabled={page === 'loading' || session.loadingOlder} onClick={() => { void earlier() }}>
        {page === 'failed' ? t('loadOlder.failed') : page === 'loading' || session.loadingOlder ? t('loadOlder.loading') : t('loadOlder')}
      </button>}
      {turns.length === 0 ? <p role="status" className={css.notice}>{t('empty')}</p> : <table className={css.table}>
        <thead><tr><th scope="col">{t('column.scope')}</th>{COLUMNS.map(([, label]) => <th scope="col" key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{turns.map(turn => <Fragment key={turn.turn}>
          <tr className={css.turn}><th scope="row"><button type="button" aria-expanded={expanded.has(turn.turn)} onClick={() => { toggle(turn.turn) }}>
            {t('turn.label', { turn: turn.turn })}{turn.running ? ` · ${t('state.running')}` : ''}
          </button></th>{values(turn, t)}</tr>
          {expanded.has(turn.turn) && turn.steps.map(step => <tr key={step.step}>
            <th scope="row">{t('step.label', { step: step.step })}{step.start === null && <span className={css.partial}>{t('step.partial')}</span>}{step.interrupted && <span className={css.partial}>{t('state.interrupted')}</span>}</th>
            {values(step, t)}
          </tr>)}
        </Fragment>)}</tbody>
      </table>}
    </section>
  )
}
