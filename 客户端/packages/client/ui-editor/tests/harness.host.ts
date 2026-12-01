/** Real filesystem, Session scope lookup, and managed subprocess fixture for IDE Host tests. */
import { deepStrictEqual } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import WorkspaceFiles from '@deepseek-ai/dsh-api-workspace-files'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import * as EditorHost from '../src/index.ts'

export const signal = (): AbortSignal => new AbortController().signal

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
  })
}

export async function openHost(overrides: Partial<EditorHost.Config> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ide-host-')))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SandboxPolicy, { mode: 'danger-full-access', workspaceRoot: root })
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(WorkspaceFiles)
  const id = SessionId('ide-host-session')
  ctx.sessions.create(id, { meta: { cwd: workspace } })
  const lookup = ctx.typert.lookups.get('workspaceFileScope')
  if (lookup === undefined) throw new Error('workspace file scope lookup missing')
  const scope = await lookup.resolve(id)
  deepStrictEqual<WorkspaceFileScope>(scope, { sessionId: id, workspaceRoot: workspace })
  const fiber = await ctx.plugin(EditorHost, { ...EditorHost.Config(), ...overrides })
  return {
    ctx, root, workspace, scope, fiber,
    dispose: async () => {
      await ctx.fiber.dispose()
      // root is the canonical private mkdtemp directory acquired by this fixture.
      await rm(root, { recursive: true, force: true })
    },
  }
}
