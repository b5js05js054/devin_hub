/** Explicit continuation authorization for the goal visible in the recovery page. */
import { useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { GoalActivation, GoalProjection, GoalRef } from '@deepseek-ai/dsh-goal/client'
import type { GoalActionResult, GoalActivationInjected } from './slots.ts'

/** A live activation source and the human's versioned resume operation. */
export interface GoalRecoveryInjected extends GoalActivationInjected {
  /** Authorize the goal revision displayed when the user pressed the button. */
  readonly authorize: (ref: GoalRef) => Promise<GoalActionResult>
}

type Props = PropsRuntime<'activity.recovery.section'> & PropsLocale<'goal'> & InjectFace<GoalRecoveryInjected>

/** The durable phase and the host's current authorization answer. */
function phaseLabel(phase: GoalProjection['goal']['phase'], activation: GoalActivation | undefined) {
  if (phase === 'complete') return 'recovery.complete'
  if (phase === 'paused') return 'phase.paused'
  if (phase === 'blocked') return 'phase.blocked'
  if (activation === undefined) return 'recovery.unknown'
  return activation === 'armed' ? 'phase.active' : 'recovery.disarmed'
}

/** Render one exact revision so pending feedback cannot carry over to its successor. */
function GoalRevision({ projection, activation, canResume, authorize, isCurrentSession, t }: Pick<Props, 'authorize' | 'isCurrentSession' | 't'> & {
  projection: GoalProjection; activation: GoalActivation | undefined; canResume: boolean
}) {
  const { goal, roundsStarted } = projection
  const [state, setState] = useState<'idle' | 'pending' | 'failed' | 'accepted'>('idle')
  const submitting = useRef(false)
  const resumable = goal.phase === 'paused' || goal.phase === 'blocked'
    || (goal.phase === 'active' && activation === 'disarmed')
  const status = phaseLabel(goal.phase, activation)
  const label = state === 'pending' ? 'recovery.pending' : state === 'accepted' ? 'recovery.accepted' : 'recovery.authorize'
  const resume = async () => {
    if (submitting.current || !isCurrentSession()) return
    submitting.current = true
    setState('pending')
    try {
      const result = await authorize({ id: goal.id, revision: goal.revision })
      setState(result.ok ? 'accepted' : 'failed')
    } catch (error) {
      // A transport failure leaves the outcome unknown until a new authoritative read.
      console.warn('[ui-goal] recovery authorization failed:', error)
      setState('failed')
    } finally {
      submitting.current = false
    }
  }
  return <>
    <strong>{goal.objective}</strong>
    <p>{t(status)}</p>
    <p>{t('recovery.rounds', { count: roundsStarted, limit: goal.maxGoalRounds })}</p>
    {goal.blockedReason && <p>{goal.blockedReason.message}</p>}
    {resumable && (roundsStarted >= goal.maxGoalRounds ? <p>{t('recovery.exhausted')}</p>
      : canResume ? <Button variant="outline" size="sm" disabled={state === 'pending' || state === 'accepted'}
        onClick={() => { void resume() }}>{t(label)}</Button> : <p>{t('recovery.readOnly')}</p>)}
    {state === 'failed' && <p role="alert">{t('recovery.failed')}</p>}
  </>
}

function VisibleGoal({ useProjection, useSessions, useSession, useGoalActivation, useAccess, isCurrentSession, sessionId, authorize, t }: Props) {
  const projection = useProjection('goal')
  const openState = useSession(state => state.openState)
  const readState = useSessions(state => state.projectionsBySession[sessionId]?.state)
  const activation = useGoalActivation(state => state.id === projection?.goal.id
    && state.revision === projection?.goal.revision ? state.activation : undefined)
  const canResume = useAccess('goals/resume')
  if (openState === 'error' || readState === 'error' || readState === 'migration-required') {
    return <p role="alert">{t('recovery.unavailable')}</p>
  }
  if (projection === null) return <p>{t('recovery.empty')}</p>
  if (projection === undefined) return <p role="status">{t(readState === 'ready' ? 'recovery.unavailable' : 'recovery.loading')}</p>
  return <GoalRevision key={JSON.stringify([sessionId, projection.goal.id, projection.goal.revision])}
    projection={projection} activation={activation} canResume={canResume} authorize={authorize} isCurrentSession={isCurrentSession} t={t} />
}

/**
 * Show the current goal after checking the caller's read access for this Session.
 * @param props - bound Session projection, activation, permission hooks and resume operation.
 * @returns the authorized view or a permission notice.
 */
export function GoalRecovery(props: Props) {
  return props.useAccess('goals/get') ? <VisibleGoal {...props} /> : <p>{props.t('recovery.denied')}</p>
}
