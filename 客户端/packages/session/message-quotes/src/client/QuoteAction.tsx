/** Plugin-owned action for the Conversation's admitted native selection. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { NS } from './locales.ts'
import css from './QuoteAction.module.css'

type QuoteActionProps = PropsRuntime<'conversation.quote.selection'> & PropsLocale<typeof NS>

/**
 * Insert the live reply selection without replacing the existing composer draft.
 * @param props - Selection callbacks and the framework-provided locale seat.
 * @returns a keyboard-accessible action preserving pointer selection until insertion.
 */
export function QuoteAction({ readText, clearSelection, insertQuote, dismiss, t }: QuoteActionProps) {
  return <Button className={css.action} size="sm"
    onPointerDown={(event) => { event.preventDefault() }}
    onClick={() => {
      const text = readText()
      if (text !== null && insertQuote(text)) clearSelection()
      dismiss()
    }}>{t('selection.quote')}</Button>
}
