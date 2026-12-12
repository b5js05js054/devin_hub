/** Original-file capability with contributions for explicit file and image targets. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileActions, DesktopFileActions, FileActionSource } from '../types.ts'
import { BrowserFileActions } from './files.ts'
import { en, zh, type FileActionKey } from './locales.ts'

export type { FileActions, FileActionSource, FileSaveResult, DesktopFileActions } from '../types.ts'
declare module '@deepseek-ai/cordis' {
  interface Context { /** Original-file saves and image clipboard operations. */ fileActions: FileActions }
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { /** Original-file action copy. */ fileActions: FileActionKey }
}
/** Native adaptation is optional; file reading remains with each source owner. */
export const inject = []

/** @param ctx - owning browser context. */
export function apply(ctx: Context): void {
  const bridge = (window as Window & { dshDesktop?: { protocolVersion: number; fileActions?: DesktopFileActions } }).dshDesktop
  const actions = new BrowserFileActions(bridge?.protocolVersion === 1 ? bridge.fileActions : undefined)
  ctx.provide('fileActions', actions)
  ctx.effect(() => () => { actions.dispose() })
  ctx.inject(['contextMenus', 'locale', 'remote', 'remote.workspaceFiles'], (child) => {
    child.effect(() => child.locale.register('fileActions', { en, zh }))
    const t = child.locale.bind('fileActions')
    const lifetime = new AbortController()
    child.effect(() => () => { lifetime.abort() })
    const save = async (source: FileActionSource, mode: 'download' | 'saveAs'): Promise<void> => {
      const result = await actions.save(source, mode, lifetime.signal)
      lifetime.signal.throwIfAborted()
      if (result.status === 'cancelled') return
      child.contextMenus.notify(t(result.status === 'requested' ? 'requested' : 'saved'), true,
        result.status !== 'saved' ? undefined : {
          label: t('reveal'), failureLabel: t('revealFailed'), run: () => actions.reveal(result.path),
        })
    }
    const menu = (source: FileActionSource, image: boolean) => [
      ...image ? [{
        id: 'copyImage', label: t('copyImage'), failureLabel: t('copyFailed'),
        run: async () => {
          await actions.copyImage(source, lifetime.signal)
          lifetime.signal.throwIfAborted()
          child.contextMenus.notify(t('copied'), true)
        },
      }] : [],
      { id: 'download', label: t('download'), failureLabel: t('saveFailed'), run: () => save(source, 'download') },
      ...actions.canSaveAs ? [{ id: 'saveAs', label: t('saveAs'), failureLabel: t('saveFailed'), run: () => save(source, 'saveAs') }] : [],
    ]
    const original = (sessionId: SessionId, path: string, mediaType: string): FileActionSource => ({
      url: '', name: path.replaceAll('\\', '/').split('/').pop() ?? path, mediaType,
      read: async (signal) => {
        const result = await child.remote.workspaceFiles.readBytes(sessionId, path, {}, signal)
        signal.throwIfAborted()
        if (!result.ok) throw result.error
        return new Blob([new Uint8Array(result.value.data)], { type: mediaType })
      },
    })
    child.effect(() => child.contextMenus.register({
      id: 'file-actions', target: 'file', order: 200,
      resolve: (target) => {
        const extension = target.path.split('.').pop()?.toLowerCase()
        const mediaType = extension === 'png' ? 'image/png' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg'
          : extension === 'webp' ? 'image/webp' : extension === 'gif' ? 'image/gif' : 'application/octet-stream'
        return menu(original(target.sessionId, target.path, mediaType), mediaType.startsWith('image/'))
      },
    }))
    child.effect(() => child.contextMenus.register({
      id: 'file-actions', target: 'image', order: 100,
      resolve: target => menu(target.path !== undefined && target.sessionId !== undefined
        ? original(target.sessionId, target.path, target.mediaType ?? 'image/png') : target, true),
    }))
  })
}
