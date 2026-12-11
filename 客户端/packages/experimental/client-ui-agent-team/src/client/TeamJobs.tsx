/** Read-only background jobs visible from the open Team conversation. */
import { useEffect } from 'react'
import type { IJobs, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import { StateDot, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/types'
import { NS, type TeamKey } from './locales.ts'
import css from './TeamAction.module.css'

/** The panel can watch the roster and read its rows. */
export interface TeamJobsInjected {
  hooks: { jobs: IJobs['state'] }
  watchRows: IJobs['watchRows']
}

type TeamJobsProps = PropsRuntime<'conversation.agent-team.jobs'> & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<TeamJobsInjected>

const jobStates = {
  running: { label: 'memberStatus.running', dot: 'ongoing' },
  stopping: { label: 'job.stopping', dot: 'warning' },
  completed: { label: 'status.completed', dot: 'done' },
  killed: { label: 'job.cancelled', dot: 'warning' },
  failed: { label: 'memberStatus.failed', dot: 'error' },
} satisfies Record<JobView['status'], { label: TeamKey; dot: StateDotState }>

/**
 * Watch the current conversation for the lifetime of the open panel.
 * @param props - Session identity, jobs selector, roster watch and localized copy.
 * @returns the visible job rows or a notice when the service supplies none.
 */
export function TeamJobs({ sessionId, useJobs, watchRows, renderFactorySlot, t }: TeamJobsProps) {
  const rows = useJobs(snapshot => snapshot.rows[sessionId])
  useEffect(() => watchRows(sessionId), [sessionId, watchRows])
  if (!rows?.length) return <p className={css.emptyNotice}>{t('job.empty')}</p>

  return (
    <section>
      <h3>{t('jobs')}<span className={css.count}>{rows.length}</span></h3>
      <ul className={`${css.tasks} ${css.jobList}`} aria-label={t('jobs')}>
        {rows.map((job) => {
          const state = jobStates[job.status]
          const detail = job.progress ?? job.detail
          return (
            <li key={job.id} className={css.task}>
              <div className={css.taskTitle}>
                <strong>{job.label}</strong>
                <span className={css.taskState}><StateDot state={state.dot} />{t(state.label)}</span>
              </div>
              <div className={css.meta}>
                <span>{t('job.source', { kind: job.kind })}</span>{' '}
                <span>{t(job.owner === undefined ? 'job.public' : 'current')}</span>
              </div>
              {job.owner !== undefined && renderFactorySlot('delegation.identity', { parentSessionId: job.owner, jobId: job.id })}
              {detail && <p>{detail}</p>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
