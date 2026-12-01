/** Real Loader/Include composition with source-plane Typert dispatch and Session lookup. */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import TypertGateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access'
import WorkspaceFiles from '@deepseek-ai/dsh-api-workspace-files'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import Lsp, { LspProviderId } from '@deepseek-ai/dsh-lsp'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { afterEach, expect, it } from 'vitest'
import * as EditorHost from '../src/index.ts'
import { git } from './harness.host.ts'

let ctx: Context | undefined
let root: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  // root is the canonical private directory returned by this test's mkdtemp.
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

it('loads both IDE Remotes from cordis.yml and dispatches Git and language requests through Session lookup', { timeout: 180_000 }, async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'ide-loader-')))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  await writeFile(join(workspace, 'saved.ts'), 'const saved = 1\n')
  git(workspace, 'init', '--initial-branch=loader')
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-subprocess-local', LocalSubprocessRuntime],
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-sandbox-policy', SandboxPolicy],
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-api-remote-access', RemoteAccessService],
    ['@deepseek-ai/dsh-api-gateway', TypertGateway],
    ['@deepseek-ai/dsh-api-workspace-files', WorkspaceFiles],
    ['@deepseek-ai/dsh-lsp', Lsp],
    ['@deepseek-ai/dsh-client-ui-editor', EditorHost],
  ])
  const configurations: Record<string, object> = {
    '@deepseek-ai/dsh-fs-local': { cwd: workspace },
    '@deepseek-ai/dsh-sandbox-policy': { mode: 'danger-full-access', workspaceRoot: workspace },
  }
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([...modules.keys()].map(name => ({
    name: `cordis:${name}`, ...(configurations[name] === undefined ? {} : { config: configurations[name] }),
  }))))
  ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  for (const [name, plugin] of modules) ctx.loader.builtins[name] = plugin
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const id = SessionId('ide-loader-session')
  ctx.sessions.create(id, { meta: { cwd: workspace } })
  const peer = new Peer(ctx, { principal: { kind: 'owner' } })
  const invoke = (namespace: string, method: string, args: Record<string, unknown>) => ctx!.typertGateway.invoke({ peer, namespace, method, args })
  expect(await invoke('ideGit', 'status', { workspaceFileScopeId: id })).toEqual({
    branch: 'loader', detached: false, truncated: false,
    entries: [{ path: 'saved.ts', indexStatus: '?', worktreeStatus: '?', untracked: true }],
  })
  const range = { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } }
  ctx.lsp.registerProvider({
    id: LspProviderId('loader-fixture'), extensionToLanguage: { '.ts': 'typescript' },
    async query(request) {
      if (request.operation === 'diagnostics') return { kind: 'diagnostics', diagnostics: [{ range, severity: 'warning', message: 'saved warning' }] }
      return { kind: 'locations', locations: [{ uri: pathToFileURL(join(workspace, 'saved.ts')).href, range }], resolvedWorkspaceUri: pathToFileURL(workspace).href }
    },
  })
  const position = { line: 0, character: 8 }
  const location = { locations: [{ absolutePath: join(workspace, 'saved.ts'), range }], truncated: false }
  expect(await invoke('ideLanguage', 'definition', { workspaceFileScopeId: id, path: 'saved.ts', position })).toEqual(location)
  expect(await invoke('ideLanguage', 'references', { workspaceFileScopeId: id, path: 'saved.ts', position })).toEqual(location)
  expect(await invoke('ideLanguage', 'diagnostics', { workspaceFileScopeId: id, path: 'saved.ts' })).toEqual({
    diagnostics: [{ range, severity: 'warning', message: 'saved warning' }], truncated: false,
  })
  await expect(invoke('ideGit', 'status', { workspaceFileScopeId: 'missing' })).rejects.toMatchObject({ code: 'gateway/lookup-not-found' })
  await expect(invoke('ideGit', 'status', { workspaceFileScopeId: id, workspaceRoot: root })).rejects.toMatchObject({ code: 'gateway/arguments-invalid' })
  await expect(invoke('ideGit', 'diff', { workspaceFileScopeId: id, path: '../outside.txt', staged: false })).rejects.toMatchObject({ code: 'ide-host/outside-workspace' })
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:@deepseek-ai/dsh-client-ui-editor')
  expect(entry?.fiber).toBeDefined()
  await entry!.fiber!.dispose()
  expect(ctx.get('ideGit')).toBeUndefined()
  expect(ctx.get('ideLanguage')).toBeUndefined()
  await expect(invoke('ideGit', 'status', { workspaceFileScopeId: id })).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' })
})
