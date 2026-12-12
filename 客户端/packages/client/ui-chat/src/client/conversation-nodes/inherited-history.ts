/** Chat divider at the latest loaded inherited Session marker. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConversationLocation, ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { chatNode } from './common.ts'

declare module '../contract/chat-nodes.ts' {
  interface ChatNodeDataMap {
    /** Inherited-history divider, positioned at the latest marker. */
    'inherited-history': Record<never, never>
  }
}

interface InheritedMarker {
  readonly seq: number
  readonly location: ConversationLocation
}

/** One replayable divider shared by all inherited markers; later markers advance it without scanning history. */
export const inheritedHistoryDefinition: ConversationNodeDefinition<InheritedMarker> = {
  kind: 'inherited-history', target: 'chat',
  match: event => event.type === 'session/end-seed' && event.data.inherited === true
    ? { id: 'inherited-history', role: 'start' }
    : null,
  start: (_context, match) => ({ seq: match.event.seq, location: match.location }),
  update: (_context, match) => ({ seq: match.event.seq, location: match.location }),
  buildViewNode: context => context.state === undefined ? null
    : chatNode(context, 'inherited-history', context.state.seq, {}, { location: context.state.location, groupTree: 'turn' }),
}

/**
 * Register the inherited-history divider through the ordinary Chat Definition registry.
 * @param ctx - owning Chat plugin context.
 */
export function registerInheritedHistoryConversationNode(ctx: Context): void {
  ctx.uiConversation.events.register(inheritedHistoryDefinition)
}
