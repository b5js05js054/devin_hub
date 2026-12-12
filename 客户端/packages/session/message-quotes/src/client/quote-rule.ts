/** Markdown blockquotes become atomic UserText nodes with display-only separators. */
import type { UserTextNode, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { messageQuoteRanges, quoteTextOf } from './quote-text.ts'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    /** Literal decoded blockquote text, without reference decoration. */
    quote: { readonly text: string }
  }
}

function separator(text: string, start: number, end: number): UserTextNode<'text'> | undefined {
  if (end - start < 2) return undefined
  return { id: 'text', start, end, data: { text: text.slice(start, end), display: '\n'.repeat(end - start - 2) || ' ' } }
}

/** Recognize explicit quotes before inner reference candidates and compact adjacent blank lines for display. */
export const quoteRule: UserTextRule<'quote'> = {
  id: 'quote',
  order: -10,
  match(text, from) {
    for (const range of messageQuoteRanges(text)) {
      if (range.end < from) continue
      let before = range.start
      while (text[before - 1] === '\n') before--
      const leading = before >= from ? separator(text, before, range.start) : undefined
      if (leading !== undefined) return leading
      if (range.start >= from) {
        return { id: 'quote', start: range.start, end: range.end, data: { text: quoteTextOf(text.slice(range.start, range.end)) } }
      }
      let after = range.end
      while (text[after] === '\n') after++
      const trailing = separator(text, range.end, after)
      if (trailing !== undefined) return trailing
    }
    return undefined
  },
}
