/** Shared optional-card frame; no effect starts work while a card is displayed. */
import { useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ActionCardDecision, ActionCardFields, ActionCardProposal, ActionCardResult } from '../types.ts'
import css from './Card.module.css'

/** Card body receives a bound explicit user action and the authoritative receipt. */
export interface ActionBodyOwner {
  readonly proposal: ActionCardProposal
  readonly decision: ActionCardDecision | undefined
  readonly act: (verb: string, payload?: ActionCardFields) => Promise<ActionCardResult | undefined>
}
/** Localized shared frame chrome. */
export interface CardLabels { readonly dismiss: string; readonly pending: string; readonly failed: string }

/** @param props - proposal, receipt and card-bound actions. @returns an accessible card; unknown kinds are dismiss-only. */
export function CardFrame({ proposal, decision, act, labels, renderBody }: ActionBodyOwner & {
  readonly labels: CardLabels
  readonly renderBody: ((owner: ActionBodyOwner) => ReactNode) | undefined
}) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const running = useRef(false)
  const run: ActionBodyOwner['act'] = async (verb, payload) => {
    if (running.current) return undefined
    running.current = true; setPending(true); setFailed(false)
    try { const result = await act(verb, payload); setFailed(result === undefined || result.status === 'refused' || result.status === 'unconfirmed'); return result }
    catch (_error) { setFailed(true); return undefined }
    finally { running.current = false; setPending(false) }
  }
  if (decision?.phase === 'dismissed') return null
  const body = renderBody?.({ proposal, decision, act: run })
  return <section className={css.card} role="region" aria-label={proposal.title} aria-busy={pending} data-action-card={proposal.cardId}>
    <h3>{proposal.title}</h3><details><summary>{proposal.brief}</summary><p>{proposal.brief}</p></details>
    {failed ? <p role="alert">{labels.failed}</p> : null}
    <fieldset disabled={pending} className={css.actions}>{body}
      {decision === undefined || decision.phase === 'failed' ? <Button size="sm" disabled={pending} onClick={() => { void run('dismiss') }}>{pending ? labels.pending : labels.dismiss}</Button> : null}
    </fieldset>
  </section>
}
