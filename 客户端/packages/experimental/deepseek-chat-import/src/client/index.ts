/** Optional import action mounted at the sidebar footer; the Host enforces owner access independently. */
import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import remote from '@deepseek-ai/dsh-deepseek-chat-import/remote'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsLocale, PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import { ImportSessions, type ImportSessionsProps } from './ImportSessions.tsx'
import { uploadArchive } from './upload.ts'
import { en, zh, type ImportKey } from './locales.ts'

export const inject = ['remote', 'remoteAccess', 'slots', 'locale', 'sessions', 'workspaces']
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { deepseekChatImport: ImportKey }
}
type Injected = Pick<ImportSessionsProps, 'limits' | 'upload' | 'refresh'>
type ActionProps = PropsRuntime<'sidebar.footer.action'> & PropsLocale<'deepseekChatImport'> & InjectFace<Injected>
/** Adapt framework snapshots to plain dialog inputs. */
function ImportAction(props: ActionProps) {
  const allowed = props.useRemoteAccess('deepseekChatImport/limits')
  const workspaces = props.useWorkspaces(snapshot => snapshot.items)
  return createElement(ImportSessions, { t: props.t, allowed,
    workspaces: workspaces.map(item => ({ id: item.workspaceId, title: item.title })),
    limits: props.limits, upload: props.upload, refresh: props.refresh })
}
/**
 * Mount generated Remote methods and the localized, permission-aware action.
 * @param ctx - Browser plugin Context.
 * @returns Disposer withdrawing UI before its Remote methods.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.deepseekChatImport', ...inject.slice(1)], (child) => {
    child.effect(() => child.locale.register('deepseekChatImport', { en, zh }))
    child.slots.inject('sidebar.footer.action', () => child.slots.register({
      name: 'sidebar.footer.action', id: 'deepseek-chat-import', locale: 'deepseekChatImport',
      inject: (): Injected => ({
        limits: async () => {
          const result = await child.remote.deepseekChatImport.limits()
          if (!result.ok) throw new Error(result.error.message)
          return result.value.maxUploadBytes
        },
        upload: uploadArchive,
        refresh: async () => { await child.sessions.refresh() },
      }),
    }, ImportAction))
  })
  return async () => { await ui.dispose(); await unmount() }
}
