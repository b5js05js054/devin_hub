/** Literal compact quote display used by editor decorators and the quote Factory. */
import { HoverCard, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { QuotePreviewInput } from './contract/slots.ts'
import css from './QuotePreview.module.css'

type Props = Pick<FactoryComponentPropsOf<'conversation.quote.preview'>, keyof QuotePreviewInput>

/**
 * Render an inert excerpt, optional readable summary, and an independent removal button.
 * @param props - literal content and optional localized editor removal action.
 * @returns a width-capped excerpt with a full-text hover card.
 */
export function QuotePreview({ text, summary, removal }: Props) {
  return <HoverCard inline openDelayMs={0}
    anchor={<span className={css.quote} data-quote-preview="">
      {removal === undefined ? null : <button type="button" className={css.remove} aria-label={removal.label}
        onPointerDown={(event) => { event.preventDefault(); event.stopPropagation() }}
        onKeyDown={(event) => { event.stopPropagation() }}
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); removal.onRemove() }}
      ><IconCloseOutlineRegular size={12} /></button>}
      <span className={css.source} data-quote-preview-text="">{summary === undefined ? text : <>
        <span aria-hidden="true">{summary.label}</span>
        <span className={css.visuallyHidden}>{summary.title}{summary.detail === undefined ? '' : ` ${summary.detail}`}</span>
        {' '}<span className={css.inlineBody}>{summary.body}</span>
      </>}</span>
    </span>}
    content={<span className={css.popover} data-quote-popover="">{summary === undefined ? text : <>
      <span className={css.summaryTitle}>{summary.title}</span>
      {summary.detail === undefined ? null : <span className={css.summaryDetail}>{summary.detail}</span>}
      <span>{summary.body}</span>
    </>}</span>}
  />
}
