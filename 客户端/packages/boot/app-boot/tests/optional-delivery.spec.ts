/** Optional delivery is observed through the actual profile manager, without importing provider code. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, onTestFinished } from 'vitest'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '../src/index.ts'

const repository = resolve(import.meta.dirname, '../../../..')

/** Copy only the real distribution metadata; discovery must not need a provider implementation. */
function metadataInstallation(root: string, directory: string): { anchor: string; name: string } {
  const source = join(repository, directory)
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as {
    name: string; icon?: string; dsh?: { bundle?: { patch: string } }
  }
  const installation = join(root, 'installation')
  const target = join(installation, 'node_modules', manifest.name)
  mkdirSync(target, { recursive: true })
  cpSync(join(source, 'package.json'), join(target, 'package.json'))
  if (manifest.icon !== undefined && existsSync(join(source, manifest.icon))) cpSync(join(source, manifest.icon), join(target, manifest.icon))
  if (existsSync(join(source, 'locale'))) cpSync(join(source, 'locale'), join(target, 'locale'), { recursive: true })
  const patch = manifest.dsh?.bundle?.patch
  if (patch !== undefined && existsSync(join(source, patch))) cpSync(join(source, patch), join(target, patch))
  const anchor = join(installation, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'isolated-installation', dependencies: { [manifest.name]: '0.2.2-rc.7' } }))
  return { anchor, name: manifest.name }
}

it.each([
  { directory: 'read-aloud-bundle', title: 'Read aloud', chinese: '语音朗读' },
  { directory: 'office-frame-forwarding-bundle', title: 'Office read-only preview', chinese: 'Office 只读预览' },
  { directory: 'deepseek-chat-import', title: 'Import DeepSeek chats', chinese: '导入 DeepSeek 聊天' },
  { directory: 'client-ui-connectors', title: 'Connectors', chinese: '连接器' },
  { directory: 'timeline', title: 'Timeline', chinese: '时间线' },
  { directory: 'cua-bundle', title: 'Computer Use', chinese: '电脑操作' },
])('offers shipped $directory as an Official default-off bundle without executing providers', async ({ directory, title, chinese }) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-optional-delivery-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const { anchor, name } = metadataInstallation(root, `packages/experimental/${directory}`)
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [])
  const config = join(dir, 'cordis.yml')
  writeFileSync(config, JSON.stringify([{ id: 'manager', name: 'cordis:manager' }]))
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const ctx = await boot('optional-delivery', config, [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    ctx.loader.builtins.manager = PluginManager
  })
  const offered = (await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)
  expect(offered).toMatchObject({ official: true, optional: true, availability: 'installation', enabled: false, installed: false,
    meta: { title: { en: title, zh: chinese } } })
  expect(offered?.error).toBeUndefined()
  expect(offered?.rows.length).toBeGreaterThan(0)
  expect(offered?.meta?.icon).toMatch(/^data:image\/svg\+xml;base64,/)
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual([])
  expect([...ctx.loader.entries()].some(entry => entry.options.name.includes('text-to-speech'))).toBe(false)
})

it.each([
  { directory: 'liveshare', title: 'LiveShare', chinese: '会话分享' },
  { directory: 'cua-mcp', title: 'Computer Use MCP', chinese: '电脑操作 MCP' },
])('keeps shipped $directory hidden until explicitly selected, without starting its application', async ({ directory, title, chinese }) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-hidden-delivery-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const { anchor, name } = metadataInstallation(root, `packages/experimental/${directory}`)
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [])
  const config = join(dir, 'cordis.yml')
  writeFileSync(config, JSON.stringify([{ id: 'manager', name: 'cordis:manager' }]))
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const ctx = await boot('hidden-delivery', config, [], ctx => {
    owner = ctx; ctx.provide('profileContext', profile); ctx.loader.builtins.manager = PluginManager
  })
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toBeUndefined()
  const manifest = readProfileManifest('test', dir)
  manifest.dsh = { profile: { bundles: [name] } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  const selected = (await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)
  expect(selected).toMatchObject({ optional: true, official: true, enabled: true, installed: false,
    meta: { title: { en: title, zh: chinese } } })
  expect(selected?.error).toBeUndefined()
  expect(selected?.meta?.icon).toMatch(/^data:image\/svg\+xml;base64,/)
  expect(selected?.rows.length).toBeGreaterThan(0)
  expect([...ctx.loader.entries()].some(entry => entry.options.name === name)).toBe(false)
})
