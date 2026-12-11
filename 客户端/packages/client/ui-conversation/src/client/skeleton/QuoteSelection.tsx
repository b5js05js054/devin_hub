/** Native reply selection action scoped to one mounted Conversation body. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConversationContentProps } from '../contract/slots.ts'
import css from './ConversationRoot.module.css'

const REPLY = '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"])'
const EXCLUDED = 'button, [hidden], [inert], [aria-hidden="true"], [data-turn-process-inline], [data-turn-process-hidden="true"]'

function selectedReply(body: HTMLElement, selection: Selection | null): string | null {
  if (selection === null || selection.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
  const end = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement
  if (start === null || end === null) return null
  const reply = start.closest(REPLY)
  if (reply === null || reply !== end.closest(REPLY) || reply.closest('[data-conversation-content]') !== body
    || reply.closest('[data-conversation-view="chat"]') === null
    || start.closest(EXCLUDED) !== null || end.closest(EXCLUDED) !== null) return null
  const text = selection.toString()
  return text.trim() === '' ? null : text
}

type QuoteSelectionProps = Pick<ConversationContentProps, 'appendQuote' | 't'> & { body: HTMLElement }

/**
 * Offer to quote the current reply selection into the adjacent composer.
 * @param props - Conversation body, scoped draft action and localized copy.
 * @returns the action while this Chat contains a nonempty reply selection.
 */
export function QuoteSelection({ body, appendQuote, t }: QuoteSelectionProps) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    const doc = body.ownerDocument
    const update = (): void => { setAvailable(selectedReply(body, doc.getSelection()) !== null) }
    doc.addEventListener('selectionchange', update)
    return () => doc.removeEventListener('selectionchange', update)
  }, [body])

  if (!available) return null
  return <Button className={css.quoteButton} size="sm" variant="outline"
    onPointerDown={event => { event.preventDefault() }}
    onClick={() => {
      const selection = body.ownerDocument.getSelection()
      const text = selectedReply(body, selection)
      if (text !== null && appendQuote(text) && selectedReply(body, selection) !== null) selection?.removeAllRanges()
      setAvailable(false)
    }}>{t('input.quote')}</Button>
}
