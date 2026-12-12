/** Quotation action dictionaries owned by this plugin. */

/** Dictionary namespace for quote actions. */
export const NS = 'message-quotes'

/** Simplified Chinese key source. */
export const zh = {
  'selection.quote': '引用选中文字',
} as const

/** Typed quotation action keys. */
export type QuoteKey = keyof typeof zh

/** English dictionary with the same keys as the Chinese source. */
export const en: Record<QuoteKey, string> = {
  'selection.quote': 'Quote selected text',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Quotation selection action copy. */
    'message-quotes': QuoteKey
  }
}
