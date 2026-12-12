/** Slot components for an independent embedded conversation. */
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderFactories, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { parseSidechatAddress } from './resource.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import css from './views.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap { 'sidechat.conversation': { kind: 'single'; scope: 'session' } }
  interface LocaleNamespaceMap { sidechat: 'title' | 'loading' | 'openFailed' | 'retry' | 'empty' | 'command' | 'description' | 'createFailed' | 'running' | 'idle' }
}
/** @param props - Sidebar resource, scoped child outlet, and labels. @returns retained child content or explicit loading/failure state. */
export function SidechatTab({ useResource, useTabInfo, SessionProvider, renderSlot, t }: PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'sidechat.conversation'> & PropsLocale<'sidechat'>) {
  const { tab } = useTabInfo()
  const resource = useResource<'sidechat'>(tab.contentId)
  return <div className={css.root} data-sidechat="">{resource.value === undefined
    ? <p role={resource.status === 'failed' ? 'alert' : 'status'}>{t(resource.status === 'failed' ? 'openFailed' : 'loading')}</p>
    : <SessionProvider session={resource.value}>{renderSlot('sidechat.conversation', {})}</SessionProvider>}</div>
}
function SidechatChatView({ renderSlot }: ConversationViewsProps) {
  return renderSlot('conversation.session', { view: 'chat' })
}
/** @param props - child Session-bound Factory capability. @returns the existing Composer and Chat under the child reference. */
export function SidechatConversation({ useSession, renderFactorySlot }: PropsRuntime<'sidechat.conversation'> & PropsRenderFactories) {
  const phase = useSession(session => session.openState === 'loading' ? 'settling' : 'active')
  return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero: false }, { slots: { views: SidechatChatView } })
}
/** @param props - Sidebar identity and live Session titles. @returns the child title. */
export function SidechatTitle({ useTabInfo, useSessions, t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'sidechat'>) {
  const id = parseSidechatAddress(useTabInfo().tab.contentId)
  const title = useSessions(state => id === undefined ? undefined : state.byId[id]?.displayTitle)
  return <>{title ?? t('title')}</>
}
/** Narrow source-list callback owned by the registration. */
export interface SidechatListInjected { readonly open: (source: SessionId, child: SessionId) => void }
/** @param props - source projection, live list, and open callback. @returns every recorded side conversation without deleting closed tabs. */
export function SidechatList({ sessionId, useProjection, useSessions, open, t }: PropsRuntime<'conversation.session.panel.section'> & InjectFace<SidechatListInjected> & PropsLocale<'sidechat'>) {
  const ids = useProjection('sideConversations')
  const rows = useSessions(state => state.byId)
  if (ids === undefined || ids.length === 0) return null
  return <ul className={css.list}>{ids.map(id => <li key={id}><button type="button" onClick={() => { open(sessionId, id) }}>{rows[id]?.displayTitle ?? id} · {t(rows[id]?.running ? 'running' : 'idle')}</button></li>)}</ul>
}

