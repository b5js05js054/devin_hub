/** Completed-turn action-card view; the registered slot owns the kind-specific body. */
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from './index.ts'
import type { ActionCardFields, ActionCardId, ActionCardResult } from '../types.ts'
import { CardFrame } from './Card.tsx'

/** Explicit Remote action bound to the current Session by registration. */
export interface ActionInjected {
  readonly act: (id: ActionCardId, verb: string, payload?: ActionCardFields) => Promise<ActionCardResult | undefined>
}
type Props = PropsRuntime<'conversation.chat.turnTail'> & PropsRenderSlots<'action.cards.body'>
  & PropsLocale<'actionCards'> & InjectFace<ActionInjected>

/** @param props - completed turn, projection and kind renderer. @returns its admitted optional card, if any. */
export function Tail({ turn, useProjection, act, renderSlot, t }: Props) {
  const view = useProjection('actionCards')
  const proposal = Object.values(view?.proposals ?? {}).find(proposal => proposal.turn === turn.turn)
  if (turn.status !== 'closed' || proposal === undefined) return null
  const decision = view?.decisions[proposal.cardId]
  return <CardFrame key={proposal.cardId} proposal={proposal} decision={decision}
    act={(verb, payload) => act(proposal.cardId, verb, payload)}
    labels={{ dismiss: t('dismiss'), pending: t('pending'), failed: t('failed') }}
    renderBody={owner => renderSlot('action.cards.body', owner, { entryKey: proposal.action })} />
}
