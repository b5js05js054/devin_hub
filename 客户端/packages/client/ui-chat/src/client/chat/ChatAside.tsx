/** Session-level content beside the transcript, with geometry owned by the Chat frame. */
import { memo } from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import css from './ChatView.module.css'

/**
 * Keep aside content outside the transcript scroll body; CSS publishes its end gutter.
 * @param props - The Chat registration's stable slot renderer.
 * @returns The zero-height Session aside layer.
 */
export const ChatAside = memo(function ChatAside({ renderSlot }: Pick<PropsRenderSlots<'conversation.chat.aside'>, 'renderSlot'>) {
  return <div className={css.asideSlot} data-chat-aside="">{renderSlot('conversation.chat.aside', {})}</div>
})
