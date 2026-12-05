/** Private, local workspace with production Session, file and IDE language services. */
import { Context } from '@deepseek-ai/cordis'
import WorkspaceFiles from '@deepseek-ai/dsh-api-workspace-files'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {} from '../../../../packages/client/ui-editor/src/index.ts'
import { HostConfig } from '../../../../packages/client/ui-editor/src/host/config.ts'
import { IdeLanguage } from '../../../../packages/client/ui-editor/src/host/language.ts'

export const signal = (): AbortSignal => new AbortController().signal
export async function openHost() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'language-edit-host-')))
  const workspace = join(root, 'workspace')
  const ctx = new Context()
  const dispose = async () => { try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) } }
  try {
    await mkdir(workspace)
    await ctx.plugin(LocalFileSystem, { cwd: workspace })
    await ctx.plugin(Sessions)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SandboxPolicy, { mode: 'danger-full-access', workspaceRoot: workspace })
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(WorkspaceFiles)
    await ctx.plugin(IdeLanguage, HostConfig())
    const sessionId = SessionId('language-edit-session')
    ctx.sessions.create(sessionId, { meta: { cwd: workspace } })
    return { ctx, workspace, root, language: ctx.get('ideLanguage')!, scope: { sessionId, workspaceRoot: workspace }, dispose }
  } catch (error) { await dispose(); throw error }
}
