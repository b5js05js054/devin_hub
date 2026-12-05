/** Register the Session-scoped IDE checkpoint review under the editor plugin's lifetime. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '../index.ts'
import { CheckpointPanel, type CheckpointInjected } from './CheckpointPanel.tsx'
import { en, zh, type CheckpointLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { ideCheckpoints: CheckpointLocaleKey }
}

function valueOf<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw result.error
  return result.value
}

/** Install the dictionary and review entry for the active workspace Session.
 * @param ctx - editor plugin context with Slots, locale and the workspace file Remote.
 */
export function installWorkspaceCheckpoints(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('ideCheckpoints', { zh, en }), 'ui-editor: checkpoint dictionaries')
  ctx.slots.inject('ide.workspace.auxiliary', () => ctx.slots.register({
    name: 'ide.workspace.auxiliary', id: 'checkpoints', locale: 'ideCheckpoints',
    inject: (id): CheckpointInjected => ({
      loadHistory: async signal => valueOf(await ctx.remote.workspaceFiles.listCheckpoints(id, signal)),
      readPreview: async (seq, signal) => valueOf(await ctx.remote.workspaceFiles.previewCheckpoint(id, seq, signal)),
      confirmRestore: async (token, signal) => valueOf(await ctx.remote.workspaceFiles.confirmCheckpoint(id, token, signal)),
    }),
  }, CheckpointPanel))
}
