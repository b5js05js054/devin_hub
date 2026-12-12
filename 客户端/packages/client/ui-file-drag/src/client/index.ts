/** File drag ownership scoped to the current Client plugin lifetime. */
import type { Context } from '@deepseek-ai/cordis'
import type { DesktopFileDrag } from '@deepseek-ai/dsh-util-file-drag'
import type { } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { FileTransfers } from './transfers.ts'
import type { FileDragService } from '../types.ts'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { en, zh } from './locales.ts'
export type { FileDragService, FileDragSource, PreparedFileDrag } from '../types.ts'
declare module '@deepseek-ai/cordis' { interface Context {/** Owner-authorized original-file drag preparation. */fileDrag: FileDragService } }
/** Feedback uses the existing context menu notice surface. */
export const inject = ['contextMenus', 'locale']
/** @param ctx - owning browser context. */
export function apply(ctx: Context): void {
  const bridge = (window as Window & { dshDesktop?: { protocolVersion: number; fileDrag?: DesktopFileDrag } }).dshDesktop
  const desktop = bridge?.protocolVersion === 1 ? bridge.fileDrag : undefined
  ctx.effect(() => ctx.locale.register('fileDrag', { en, zh }))
  const t = ctx.locale.bind('fileDrag')
  const reportFailure = (): void => { ctx.contextMenus.notify(t('failed')) }
  const transfers = new FileTransfers(desktop, reportFailure)
  ctx.provide('fileDrag', {
    native: desktop !== undefined,
    prepare: (source, signal) => transfers.prepare(source, signal),
    read: transfer => transfers.read(transfer),
    reportFailure,
  })
  ctx.effect(() => () => { transfers.dispose() })
}
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap {/** File transfer recovery guidance. */fileDrag: 'failed' } }
