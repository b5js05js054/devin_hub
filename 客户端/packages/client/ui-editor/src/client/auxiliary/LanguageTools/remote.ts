/** Session-bound query and disk-version checks for the IDE's explicit edit previews. */
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IdeEditRequest, IdeEditResult } from '../../../host/language-edit/types.ts'

export interface LanguageEditInjected {
  readonly requestLanguageEdit: (request: IdeEditRequest, signal: AbortSignal) => Promise<IdeEditResult>
  readonly languageDiskVersion: (path: string, signal: AbortSignal) => Promise<string>
}

/** Bind edit queries and confirmation checks to this Session. */
export function languageEditRemote(remote: ClientRemote, session: SessionId): LanguageEditInjected {
  return {
    requestLanguageEdit: async (request, signal) => {
      const result = await remote.ideLanguage.edit(session, request, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    languageDiskVersion: async (path, signal) => {
      const result = await remote.workspaceFiles.stat(session, path, signal)
      if (!result.ok) throw result.error
      return result.value.version
    },
  }
}
