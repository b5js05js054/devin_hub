/** Actual Timeline bundle selection applies through Plugin Manager and production HMR. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import Agents from '@deepseek-ai/dsh-agent'
import Sessions from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as Timeline from '@deepseek-ai/dsh-timeline'
import Hmr from '@deepseek-ai/dsh-hmr'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, onTestFinished } from 'vitest'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '../src/index.ts'

it('enables, unloads and re-enables the real shipped Timeline through the manager without a model call', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-optional-lifecycle-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const name = '@deepseek-ai/dsh-timeline'
  const source = resolve(import.meta.dirname, '../../../experimental/timeline')
  const packageDir = join(root, 'installation', 'node_modules', name)
  mkdirSync(packageDir, { recursive: true })
  for (const file of ['package.json', 'cordis.patch.yml', 'icon.svg']) cpSync(join(source, file), join(packageDir, file))
  cpSync(join(source, 'locale'), join(packageDir, 'locale'), { recursive: true })
  const anchor = join(root, 'installation', 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'isolated-installation', dependencies: { [name]: '0.2.2-rc.7' } }))
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [])
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const config = join(dir, 'cordis.yml')
  const modules = { manager: PluginManager, agents: Agents, sessions: Sessions, projections: Projections, prompt: Prompt, tools: Tools }
  writeFileSync(config, JSON.stringify(Object.keys(modules).map(id => ({ id, name: `cordis:${id}` }))))
  const ctx = await boot('optional-lifecycle', config, [], ctx => {
    owner = ctx
    ctx.provide('profileContext', profile)
    ctx.provide('appReady', { onReady: (listener: () => void) => { listener(); return () => {} } })
    Object.assign(ctx.loader.builtins, modules)
  })
  const tree = ctx.loader.resolve('include').subtree
  if (tree === undefined) throw new Error('The booted profile has no root Include')
  const originalImport = tree.import.bind(tree)
  // Resolve the exact patch row to its source-plane implementation; no provider or registry is replaced.
  tree.import = (specifier, stack) => specifier === name ? Timeline : originalImport(specifier, stack)
  await ctx.plugin(Timer)
  await ctx.plugin(Hmr, { root: [], ignored: [], debounce: 0 })
  await ctx.hmr.runExclusive(async () => {})
  const beforeManifest = readFileSync(join(packageDir, 'package.json'), 'utf8')
  const timelineTools = () => ctx.tools.schemas().filter(tool => tool.name.startsWith('timeline_')).map(tool => tool.name).sort()
  expect(timelineTools()).toEqual([])
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({ optional: true, enabled: false })
  const enabled = await ctx.pluginManager.setBundleEnabled(name, true)
  expect(enabled).toMatchObject({ application: 'applied', changed: true, enabled: true })
  expect(enabled.error).toBeUndefined()
  expect([...ctx.loader.entries()].find(entry => entry.options.name === name)?.fiber?.state).toBe(2)
  expect(timelineTools()).toEqual(['timeline_pull', 'timeline_read', 'timeline_report', 'timeline_tasks', 'timeline_tree'])
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual([name])
  expect(await ctx.pluginManager.setBundleEnabled(name, false)).toMatchObject({ application: 'applied', enabled: false })
  expect(timelineTools()).toEqual([])
  expect(readFileSync(join(packageDir, 'package.json'), 'utf8')).toBe(beforeManifest)
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual([])
  expect(await ctx.pluginManager.setBundleEnabled(name, true)).toMatchObject({ application: 'applied', enabled: true })
  expect(timelineTools()).toHaveLength(5)
  expect([...ctx.loader.entries()].filter(entry => entry.options.name === name)).toHaveLength(1)
})
