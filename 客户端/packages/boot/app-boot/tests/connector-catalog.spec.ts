/** A clean profile discovers official connectors without downloading their runtimes or signing in. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import { expect, it, onTestFinished } from 'vitest'
import { boot, getDshRuntimeVersion, initProfile, readProfileManifest, type ProfileContext } from '../src/index.ts'

it('offers all seven connectors on demand at the running DSH version, with none preinstalled or enabled', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-connector-catalog-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  const installation = join(root, 'installation')
  mkdirSync(installation)
  const anchor = join(installation, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'packed-installation', dependencies: {} }))
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [])
  const config = join(dir, 'cordis.yml')
  writeFileSync(config, JSON.stringify([{ id: 'manager', name: 'cordis:manager' }]))
  const profile: ProfileContext = { name: 'web', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor: anchor,
    cwd: root, home: root, startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const ctx = await boot('connector-catalog', config, [], (ctx) => {
    owner = ctx; ctx.provide('profileContext', profile); ctx.loader.builtins.manager = PluginManager
  })
  const catalog = await ctx.pluginManager.listBundles()
  for (const id of ['feishu', 'wecom', 'dingtalk', 'tencent-meeting', 'notion', 'tencent-docs', 'linear']) {
    const name = `@deepseek-ai/dsh-${id}`
    const row = catalog.find(bundle => bundle.name === name)
    expect(row, `${name}: installable offline catalog entry`).toMatchObject({ name, official: true, optional: false,
      availability: 'missing', installed: false, enabled: false, rows: [],
      installTarget: { spec: `${name}@${getDshRuntimeVersion()}`, version: getDshRuntimeVersion() } })
    expect(row?.error).toBeUndefined()
    expect(row?.meta?.icon).toMatch(/^data:image\/svg\+xml;base64,/)
  }
  expect(readProfileManifest('test', dir)).toMatchObject({ dependencies: {}, dsh: { profile: { bundles: [] } } })
  expect([...ctx.loader.entries()].map(entry => entry.options.name)).not.toContain('@deepseek-ai/dsh-feishu')
})
