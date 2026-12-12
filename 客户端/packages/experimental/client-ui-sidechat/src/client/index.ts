/** Optional browser registration: side resources, independent Composer, command, and source list. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import remote from '@deepseek-ai/dsh-client-ui-sidechat/remote'
import { parseSidechatAddress, sidechatAddress, sidechatResourceProvider } from './resource.ts'
import { SidechatTab, SidechatTitle, SidechatConversation, SidechatList, type SidechatListInjected } from './views.tsx'
export type {} from '../types.ts'
export type {} from './resource.ts'
export type {} from './views.tsx'

/** Required browser services; remote namespace activation follows generated contribution mounting. */
export const inject = ['remote', 'sessions', 'slots', 'locale', 'resources', 'commandUi', 'sidebarRight', 'sidebarRightTabs', 'uiConversation']
/**
 * Mount this plugin's generated Remote contribution and reversible UI registrations.
 * @param ctx - browser profile services.
 * @returns the disposer that withdraws contributions without deleting Sessions or saved tab history.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const releaseRemote = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.sidechat', ...inject.slice(1)], (scope) => {
    const en = { title: 'Side conversations', loading: 'Opening conversation…', openFailed: 'Could not open this conversation. Reopen it from the source panel.',
      retry: 'Retry', empty: 'No side conversations', command: 'Side conversation', description: 'Branch from this point in the right sidebar',
      createFailed: 'Could not create the side conversation. Open the source and try again.', running: 'Running', idle: 'Not running' }
    const zh: Record<keyof typeof en, string> = { title: '侧栏对话', loading: '正在打开对话…', openFailed: '无法打开此对话，请从源面板重新打开。',
      retry: '重试', empty: '暂无侧栏对话', command: '侧栏对话', description: '从当前位置分支到右侧栏', createFailed: '无法创建侧栏对话，请打开源会话后重试。', running: '正在运行', idle: '当前未运行' }
    scope.effect(() => scope.locale.register('sidechat', { en, zh }))
    const t = scope.locale.bind('sidechat')
    const notice = createSnapshotStore(false)
    let active = true
    scope.effect(() => () => { active = false })
    const open = (source: SessionId, child: SessionId) => { scope.sidebarRight.openResourceIn(source, sidechatAddress(child), { kind: 'sidechat' }) }
    scope.effect(() => scope.resources.register(sidechatResourceProvider(scope.sessions, scope.uiConversation)))
    scope.effect(() => scope.sidebarRightTabs.register({ id: '@deepseek-ai/dsh-client-ui-sidechat', kind: 'sidechat',
      patterns: ['dsh-resource://sidechat/session/**'], canOpen: address => parseSidechatAddress(address) !== undefined, title: () => t('title') }))
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({ name: 'sidebar.right.pane.tab', key: '@deepseek-ai/dsh-client-ui-sidechat',
      locale: 'sidechat', children: { 'sidechat.conversation': { kind: 'single', scope: 'session' } } }, SidechatTab))
    scope.slots.inject('sidechat.conversation', () => scope.slots.register({ name: 'sidechat.conversation' }, SidechatConversation))
    scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({ name: 'sidebar.right.pane.tab.title', key: '@deepseek-ai/dsh-client-ui-sidechat', locale: 'sidechat' }, SidechatTitle))
    scope.slots.inject('conversation.session.panel.section', () => scope.slots.register({ name: 'conversation.session.panel.section',
      id: 'sidechat', label: () => t('title'), locale: 'sidechat', order: 220, inject: (): SidechatListInjected => ({ open }) }, SidechatList))
    scope.effect(() => scope.commandUi.register({ name: 'side', label: () => t('command'), description: () => t('description'), available: () => true,
      ui: { kind: 'action', run: async (session) => {
        const result = await scope.remote.sidechat.fork({ sessionId: session.sessionId })
        if (!active) return
        if (result.ok) { open(session.sessionId, result.value.sessionId); notice.set(false) }
        else { notice.set(true); scope.logger.error(t('createFailed'), result.error) }
      } } }))
  })
  try { await ui } catch (error) { await ui.dispose(); await releaseRemote(); throw error }
  return async () => { await ui.dispose(); await releaseRemote() }
}
