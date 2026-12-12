/** The ordinary manager installer owns connector installation; only package-manager I/O is replaced. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import Tools from '@deepseek-ai/dsh-tools'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Accounts from '@deepseek-ai/dsh-client-ui-connector-account'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import McpAccounts from '@deepseek-ai/dsh-mcp-account'
import * as Notion from '@deepseek-ai/dsh-notion'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import * as operations from '@deepseek-ai/dsh-plugin-manager/operations'
import Hmr from '@deepseek-ai/dsh-hmr'
import { expect, it, onTestFinished, vi } from 'vitest'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '../src/index.ts'

it('installs a connector disabled, then explicitly enables and unloads it while retaining the dependency', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-connector-install-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const source = resolve(import.meta.dirname, '../../../connector/notion')
  const name = '@deepseek-ai/dsh-notion'
  const anchor = join(root, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'isolated-installation', dependencies: {} }))
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [])
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const modules = { manager: PluginManager, tools: Tools, prompt: Prompt, credentials: Credentials,
    accounts: Accounts, mcp: Manager, mcpAccounts: McpAccounts }
  const config = join(dir, 'cordis.yml')
  writeFileSync(config, JSON.stringify(Object.keys(modules).map(id => ({ id, name: `cordis:${id}`,
    ...id === 'credentials' ? { config: { dshHome: root, watch: false } } : {} }))))
  const ctx = await boot('connector-install', config, [], ctx => {
    owner = ctx; ctx.provide('profileContext', profile)
    ctx.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    Object.assign(ctx.loader.builtins, modules)
  })
  const tree = ctx.loader.resolve('include').subtree
  if (tree === undefined) throw new Error('The profile has no root Include')
  const originalImport = tree.import.bind(tree)
  tree.import = (specifier, stack) => specifier === name ? Notion : originalImport(specifier, stack)
  await ctx.plugin(Timer)
  await ctx.plugin(Hmr, { root: [], ignored: [], debounce: 0 })
  await ctx.hmr.runExclusive(async () => {})
  const registry = vi.spyOn(operations, 'readProfileRegistry').mockResolvedValue('https://registry.npmjs.org/')
  const install = vi.spyOn(operations, 'runProfilePnpm').mockImplementation(async (_context, args) => {
    if (args[0] !== 'add') throw new Error('This fixture replaces only the external package installation')
    const target = join(dir, 'node_modules', name)
    mkdirSync(target, { recursive: true })
    for (const file of ['package.json', 'cordis.patch.yml', 'icon.svg']) cpSync(join(source, file), join(target, file))
    cpSync(join(source, 'locale'), join(target, 'locale'), { recursive: true })
    const manifest = readProfileManifest('test', dir)
    manifest.dependencies = { ...manifest.dependencies, [name]: '0.2.2-rc.7' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    return { exitCode: 0, output: '', truncated: false, logPath: join(root, 'package-manager.log') }
  })
  onTestFinished(() => { registry.mockRestore(); install.mockRestore() })
  const result = await ctx.pluginManager.installBundle(source, { enabled: false })
  expect(result).toMatchObject({ application: 'applied', bundle: name, enabled: false, packageResult: { exitCode: 0 } })
  expect(result.error).toBeUndefined()
  expect(readProfileManifest('test', dir)).toMatchObject({ dependencies: { [name]: '0.2.2-rc.7' }, dsh: { profile: { bundles: [] } } })
  expect(ctx.mcpManager.list()).toEqual([])
  expect([...ctx.loader.entries()].some(entry => entry.options.name === name)).toBe(false)
  expect(await ctx.pluginManager.setBundleEnabled(name, true)).toMatchObject({ application: 'applied', enabled: true })
  expect([...ctx.loader.entries()].find(entry => entry.options.name === name)?.fiber?.state).toBe(2)
  await expect.poll(() => ctx.mcpManager.list()).toMatchObject([{ name: 'notion', status: { state: 'waiting-authorization' } }])
  expect(ctx.tools.schemas()).toEqual([])
  expect(await ctx.pluginManager.setBundleEnabled(name, false)).toMatchObject({ application: 'applied', enabled: false })
  expect(ctx.mcpManager.list()).toEqual([])
  expect((await ctx.systemPrompt.assemble()).sections.some(section => section.name === 'notion')).toBe(false)
  expect(readProfileManifest('test', dir).dependencies).toHaveProperty(name)
  expect(readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8')).toContain(name)
})
