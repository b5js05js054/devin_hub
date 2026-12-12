/** Browser quotation controls and literal UserText rendering. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { en, NS, zh } from './locales.ts'
import { QuoteAction } from './QuoteAction.tsx'
import { quoteRule } from './quote-rule.ts'
import { QuotedUserText } from './QuotedUserText.tsx'

export type {} from './quote-rule.ts'

/** Browser plugin name. */
export const name = 'message-quotes'
/** Services used by quote presentation. */
export const inject = ['slots', 'uiConversation', 'locale']

/**
 * Register quote selection, literal recognition, and its keyed UserText renderer.
 * @param ctx - Client root owning all quote contributions.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'message-quotes: dictionaries')
  ctx.slots.inject('conversation.quote.selection', () => ctx.slots.register({
    name: 'conversation.quote.selection', locale: NS,
  }, QuoteAction))
  ctx.effect(() => ctx.uiConversation.userText.register(quoteRule), 'message-quotes: UserText rule')
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node', key: 'quote', priority: 100,
  }, QuotedUserText))
}
