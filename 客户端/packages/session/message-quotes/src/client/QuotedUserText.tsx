/** Literal quote nodes reuse the Conversation-owned preview Factory. */
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'

/**
 * Render decoded quote text without interpreting Markdown or reference syntax.
 * @param props - matched quote node and framework Factory renderer.
 * @returns the shared clipped excerpt and full-text preview.
 */
export function QuotedUserText({ node, renderFactorySlot }: UserTextNodeProps<'quote'> & PropsRenderFactories) {
  return renderFactorySlot('conversation.quote.preview', { text: node.data.text })
}
