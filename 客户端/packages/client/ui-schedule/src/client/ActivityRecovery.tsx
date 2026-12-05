/** Session recovery page shown in the right sidebar. */
import { useId } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ScheduleCatalogEntry, ScheduleId } from '@deepseek-ai/dsh-schedule/client'
import { CatalogFeedback } from './CatalogFeedback.tsx'
import type { CatalogInjected } from './catalog-source.ts'
import { formatScheduleAbsolute } from './schedule-format.ts'
import css from './ActivityRecovery.module.css'

/** Catalog reads shared with the task detail page. */
export interface RecoveryCatalog extends Pick<CatalogInjected<ScheduleCatalogEntry>, 'hooks' | 'onRetry'> {
  /** Check the current sidebar selection at gesture time. */
  readonly isCurrentSession: () => boolean
  /** Open a reminder in the visible Session's right sidebar. */
  readonly openReminder: (id: ScheduleId) => void
}

type PageProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'schedule.manager'>
  & PropsRenderSlots<'activity.recovery.section'> & InjectFace<RecoveryCatalog>

/** Retained tasks and inbox receipts for the Session holding this page. */
function Reminders({ sessionId, openReminder, useCatalog, onRetry, t }: PageProps) {
  const catalog = useCatalog(state => state)
  const records = catalog.records.filter(record => record.sessionId === sessionId)
  return <>
    <CatalogFeedback status={catalog.status} populated={records.length > 0} onRetry={onRetry} t={t} />
    {catalog.status === 'ready' && records.length === 0 && <p>{t('recovery.noReminders')}</p>}
    {records.length > 0 && <ul>{records.map(record => <li key={record.id}>
      <Button variant="outline" size="sm" aria-label={t('card.openLabel', { title: record.title })}
        onClick={() => openReminder(record.id)}>
        {record.title}
      </Button>
      <p>{t(record.status === 'active' ? 'status.active' : 'recovery.inactive')}</p>
      {record.status === 'active' && <p>{t('list.nextPrefix')}<time dateTime={record.scheduledAt}>
        {formatScheduleAbsolute(record.scheduledAt, t('time.locale'))}
      </time></p>}
      <p>{record.lastDelivery === undefined ? t('recovery.noDelivery') : t('recovery.delivered', {
        time: formatScheduleAbsolute(record.lastDelivery.deliveredAt, t('time.locale')),
      })}</p>
    </li>)}</ul>}
  </>
}

/**
 * Render three activity sections for the bound Session. Opening the page only observes them.
 * @param props - current Session, sidebar navigation, catalog and optional feature slots.
 * @returns the labeled recovery region.
 */
export function ActivityRecovery(props: PageProps) {
  const { renderSlot, useRemoteAccess, isCurrentSession, t } = props
  const titleId = useId()
  const catalogAllowed = useRemoteAccess('schedule/catalog')
  const unavailable = <p>{t('recovery.unavailable')}</p>
  return <section className={css.page} aria-labelledby={titleId}>
    <h2 id={titleId}>{t('recovery.title')}</h2>
    <p>{t('recovery.host')}</p>
    <section><h3>{t('recovery.goal')}</h3>
      {renderSlot('activity.recovery.section', { isCurrentSession }, { entryKey: 'goal', fallback: unavailable })}
    </section>
    <section><h3>{t('recovery.reminders')}</h3>
      {catalogAllowed ? <Reminders {...props} /> : <p>{t('recovery.denied')}</p>}
      <p>{t('recovery.deliveryHint')}</p>
    </section>
    <section><h3>{t('recovery.jobs')}</h3>
      {renderSlot('activity.recovery.section', { isCurrentSession }, { entryKey: 'jobs', fallback: unavailable })}
    </section>
  </section>
}
