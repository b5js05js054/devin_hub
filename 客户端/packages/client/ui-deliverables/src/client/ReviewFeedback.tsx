/** Reusable feedback form bound to one artifact and originating Session. */
import { useRef } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { feedbackKey } from './feedback-store.ts'
import css from './ReviewFeedback.module.css'

export type { ReviewFeedbackInjected } from '../types.ts'

/** Complete framework-derived feedback form inputs. */
export type ReviewFeedbackProps = FactoryComponentPropsOf<'conversation.review.feedback'>

/**
 * Retain comments while admission is pending or fails, and clear after acceptance.
 * @param props - artifact, Session, declared draft store, locale, and submit callback.
 * @returns a Session-addressed feedback form.
 */
export function ReviewFeedback({ artifact, unavailable = false, sessionId, useStore, actions, sendFeedback, t, useSession }: ReviewFeedbackProps) {
  const key = feedbackKey(artifact)
  const draft = useStore(state => state.byArtifact[key])
  const running = useSession(state => state.running)
  const removed = useSession(state => state.removed)
  const comment = draft?.comment ?? ''
  const location = draft?.location ?? ''
  const pending = draft?.phase === 'sending'
  const submitting = useRef(false)
  const source = draft?.artifact ?? artifact
  const blocked = unavailable || removed || artifact.sessionId !== sessionId
  const submit = async (): Promise<void> => {
    if (submitting.current || pending || blocked || comment.trim() === '') return
    submitting.current = true
    actions.sending(key)
    try { await sendFeedback(source, comment, location) }
    catch (error) { actions.failed(key, error instanceof Error ? error.message : String(error)); return }
    finally { submitting.current = false }
    actions.accepted(key, running)
  }
  return <form className={css.form} data-review-feedback={artifact.kind} aria-label={t('feedback.title')} onSubmit={event => { event.preventDefault(); void submit() }}>
    <p>{t('feedback.session', { sessionId: artifact.sessionId })}</p>
    <label>{t('feedback.location')}<Input aria-label={t('feedback.location')} value={location} disabled={pending || blocked}
      onChange={event => { actions.setLocation(key, artifact, event.target.value) }} /></label>
    <label>{t('feedback.comment')}<textarea aria-label={t('feedback.comment')} value={comment} disabled={pending || blocked} rows={3}
      onChange={event => { actions.setComment(key, artifact, event.target.value) }} /></label>
    <div><Button type="submit" size="sm" variant="primary" disabled={pending || blocked || comment.trim() === ''}>
      {t(pending ? 'feedback.sending' : draft?.phase === 'failed' ? 'feedback.retry' : running ? 'feedback.queue' : 'feedback.send')}
    </Button></div>
    {blocked && <p className={css.status} role="status">{t('feedback.unavailable')}</p>}
    {draft?.phase === 'failed' && <p className={css.error} role="alert">{t('feedback.failed', { error: draft.error ?? '' })}</p>}
    {draft?.phase === 'accepted' && <p className={css.status} role="status">{t(draft.queued ? 'feedback.queued' : 'feedback.accepted')}</p>}
  </form>
}
