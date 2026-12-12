/** Hidden installation bundles stay explicitly selectable and manageable. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, onTestFinished } from 'vitest'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '../src/index.ts'

async function fixture(listedByDefault: unknown, selected: boolean, installed: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-hidden-bundle-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const name = '@test/explicit-application'
  const installation = join(root, 'installation')
  const packageDir = join(installation, 'node_modules', name)
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name, type: 'module',
    dsh: { bundle: { patch: './cordis.patch.yml', ...listedByDefault === undefined ? {} : { listedByDefault } } } }))
  writeFileSync(join(packageDir, 'cordis.patch.yml'), '[]\n')
  const anchor = join(installation, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'installation', dependencies: { [name]: '1.0.0' } }))
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, selected ? [name] : [])
  if (installed) {
    const manifest = readProfileManifest('hidden-test', dir)
    manifest.dependencies = { [name]: '1.0.0' }
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  }
  const config = join(dir, 'cordis.yml')
  writeFileSync(config, JSON.stringify([{ id: 'manager', name: 'cordis:manager' }]))
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const ctx = await boot('hidden-test', config, [], (ctx) => {
    owner = ctx; ctx.provide('profileContext', profile); ctx.loader.builtins.manager = PluginManager
  })
  return { ctx, dir, name, packageDir }
}

it('omits an unselected hidden installation bundle from discovery without changing its selection', async () => {
  const { ctx, dir, name } = await fixture(false, false, false)
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toBeUndefined()
  expect(readProfileManifest('hidden-test', dir).dsh?.profile?.bundles).toEqual([])
})

it.each([{ selected: true, installed: false }, { selected: false, installed: true }])(
  'keeps an explicitly selected $selected or profile-installed $installed hidden bundle manageable', async ({ selected, installed }) => {
    const { ctx, name } = await fixture(false, selected, installed)
    expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({ name, enabled: selected, installed })
  })

it.each([true, undefined])('retains ordinary discovery when listedByDefault is %s', async listed => {
  const { ctx, name } = await fixture(listed, false, false)
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({ name, enabled: false })
})

it('rejects a nonboolean visibility declaration at the manifest reader instead of hiding it', async () => {
  const { packageDir } = await fixture('false', false, false)
  expect(() => readProfileManifest('hidden-test', packageDir)).toThrow('dsh.bundle.listedByDefault must be a boolean')
})
