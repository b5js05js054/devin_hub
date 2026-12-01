/** File-address navigation preserves explicit Session ownership and location parameters. */
import { isAbsoluteWorkspacePath, parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceFileParams } from '@deepseek-ai/dsh-api-workspace-files/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IdeLocation } from './ide-types.ts'

interface FileTarget {
  readonly openFile: (path: string, name: string) => void
  readonly revealLocation: (location: IdeLocation) => void
}

/**
 * Open a file in its own Session, or the mounted IDE Session for an absolute address.
 * @param address - resource address; query and fragment never supply positions.
 * @param params - explicit one-based UTF-16 location parameters.
 * @param faces - retained IDE owners.
 * @param mounted - Session owning the currently mounted workspace.
 * @param cwdOf - Session workspace lookup.
 * @returns whether an IDE owner accepted the address.
 */
export function openIdeFile(address: string, params: WorkspaceFileParams | undefined, faces: ReadonlyMap<SessionId, FileTarget>, mounted: SessionId | undefined, cwdOf: (id: SessionId) => string | undefined): boolean {
  const file = parseFileAddress(address)
  if (file === undefined) return false
  const owner = file.scope === 'session' ? file.sessionId as SessionId : mounted
  const face = owner === undefined ? undefined : faces.get(owner)
  if (owner === undefined || face === undefined) return false
  const cwd = cwdOf(owner)
  if (!isAbsoluteWorkspacePath(file.path) && cwd === undefined) return false
  const path = isAbsoluteWorkspacePath(file.path) ? file.path : `${cwd!.replace(/[/\\]+$/, '')}/${file.path}`
  face.openFile(path, path.split(/[/\\]/).at(-1) ?? path)
  if (params?.line !== undefined) face.revealLocation({ path, line: params.line, column: params.column ?? 1,
    ...(params.endLine === undefined || params.endColumn === undefined ? {} : { endLine: params.endLine, endColumn: params.endColumn }) })
  return true
}
