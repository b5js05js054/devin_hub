/** Registration of the IDE's read-only auxiliary tools. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '../index.ts'
import { AuxiliaryPanel } from './AuxiliaryPanel.tsx'
import { gitReviewRemote } from './GitTools/remote.ts'
import { languageEditRemote } from './LanguageTools/remote.ts'
import type { AuxiliaryInjected } from './types.ts'
import { en, zh, type AuxiliaryLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    ideAuxiliary: AuxiliaryLocaleKey
  }
}

/** Install Git and saved-file language tools under the owning plugin's lifetime.
 * @param ctx - browser plugin context with Slots, locale and IDE Remote injections.
 */
export function installIdeAuxiliary(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('ideAuxiliary', { zh, en }), 'ui-editor: auxiliary dictionaries')
  ctx.slots.inject('ide.workspace.auxiliary', () => ctx.slots.register({
    name: 'ide.workspace.auxiliary', id: 'read-only-tools', locale: 'ideAuxiliary',
    inject: (sessionId): AuxiliaryInjected => ({
      ...gitReviewRemote(ctx.remote, sessionId),
      readGitStatus: async signal => valueOf(await ctx.remote.ideGit.status(sessionId, signal)),
      readGitDiff: async (path, staged, signal) => valueOf(await ctx.remote.ideGit.diff(sessionId, path, staged, signal)),
      ...languageEditRemote(ctx.remote, sessionId),
      findDefinition: async (path, position, signal) => valueOf(await ctx.remote.ideLanguage.definition(sessionId, path, position, signal)),
      findReferences: async (path, position, signal) => valueOf(await ctx.remote.ideLanguage.references(sessionId, path, position, signal)),
      readDiagnostics: async (path, signal) => valueOf(await ctx.remote.ideLanguage.diagnostics(sessionId, path, signal)),
    }),
  }, AuxiliaryPanel))
}

function valueOf<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw result.error
  return result.value
}
