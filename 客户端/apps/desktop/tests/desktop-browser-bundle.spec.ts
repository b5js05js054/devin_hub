import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { satisfies } from 'semver'
import { composeEntries, initProfile, loadProfileDirectory, PROFILE_TEMPLATES, readProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { DesktopProjectManager } from '../src/project-manager.ts'
import { resolveDesktopPaths } from '../src/paths.ts'
import { verifyDesktopRuntime, writeDesktopRuntime } from '../src/runtime-tree.ts'
import * as staging from '../scripts/stage-browser-bundle.ts'
import { runtimeFixture, writePackage } from './runtime-fixture.ts'

const packageName = 'dsh-computer-use-win'
const roots: string[] = []

function desktop() {
  const home = mkdtempSync(join(tmpdir(), 'dsh-browser-bundle-'))
  roots.push(home)
  const root = join(home, 'application', 'dsh')
  const runtime = runtimeFixture(root)
  const manager = new DesktopProjectManager(resolveDesktopPaths(home), { dsh: root })
  return { home, root, runtime, manager, modules: join(root, 'node_modules'), anchor: join(root, 'package.json') }
}

function seal(fixture: ReturnType<typeof desktop>) {
  return writeDesktopRuntime(fixture.root, fixture.runtime.release,
    [...fixture.runtime.sharedPackages.map(entry => entry.name), packageName], { platform: 'win32', arch: 'x64' })
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('stages the Windows browser provider, its native payload and license in the owned runtime', async () => {
  const fixture = desktop()
  expect(staging.stageDesktopBrowserBundle(fixture.root, 'win32')).toEqual([packageName])
  const directory = join(fixture.modules, packageName)
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    name: string
    version: string
    files: string[]
    peerDependencies: Record<string, string>
  }
  expect(manifest).toMatchObject({ name: packageName, version: '0.6.7+bailan.1' })
  const bridge = '@deepseek-ai/dsh-mcp-client'
  const { version: bridgeVersion } = createRequire(import.meta.url)(bridge + '/package.json') as { version: string }
  expect(satisfies(bridgeVersion, manifest.peerDependencies[bridge]!)).toBe(true)
  const runtimeManifest = JSON.parse(readFileSync(fixture.anchor, 'utf8')) as { dependencies: Record<string, string> }
  expect(runtimeManifest.dependencies[packageName]).toBe(manifest.version)
  for (const file of ['mcp/server.mjs', 'mcp/browser.mjs', 'mcp/browser-frames.mjs', 'mcp/dsh-plugin.mjs', 'mcp/user-tabs.mjs',
    'scripts/windows-uia.ps1', 'scripts/native/wcu-native-netfx.dll', 'mcp/experience.mjs', 'mcp/native-package-path.mjs', 'scripts/virtualbox-guest.ps1',
    'extension/manifest.json', 'extension/tab-access.js', 'extension-host/host.mjs', 'LICENSE', 'THIRD_PARTY.md', 'NOTICE']) {
    expect(manifest.files).toContain(file)
    expect(existsSync(join(directory, file)), file).toBe(true)
  }
  expect(existsSync(join(directory, 'tests'))).toBe(false)
  const descriptor = seal(fixture)
  expect(descriptor.sharedPackages).toContainEqual({ name: packageName, version: manifest.version, path: 'node_modules/dsh-computer-use-win' })
  await expect(verifyDesktopRuntime(fixture.root, fixture.runtime.release.version, { platform: 'win32', arch: 'x64' })).resolves.toEqual(descriptor)
  const moved = join(fixture.home, 'relocated')
  renameSync(fixture.root, moved)
  await expect(verifyDesktopRuntime(moved, fixture.runtime.release.version, { platform: 'win32', arch: 'x64' })).resolves.toEqual(descriptor)
})

it.each(['darwin', 'linux'] as const)('omits the Windows browser provider for %s targets', (platform) => {
  const fixture = desktop()
  const before = readFileSync(fixture.anchor, 'utf8')
  expect(staging.stageDesktopBrowserBundle(fixture.root, platform)).toEqual([])
  expect(readFileSync(fixture.anchor, 'utf8')).toBe(before)
  expect(existsSync(join(fixture.modules, packageName))).toBe(false)
})

it('offers the release-owned computer tools on demand in a fresh Windows profile', async () => {
  const fixture = desktop()
  staging.stageDesktopBrowserBundle(fixture.root, 'win32')
  seal(fixture)
  await fixture.manager.applyRelease()
  const loaded = loadProfileDirectory('dsh', fixture.manager.paths.profile, fixture.anchor)
  const entries = composeEntries([...loaded.layers.map(layer => layer.patches), loaded.patches])
  expect(entries.filter(entry => entry.id === 'mcp-dsh-computer-use-win')).toEqual([
    expect.objectContaining({
      name: pathToFileURL(join(fixture.modules, packageName, 'mcp', 'dsh-plugin.mjs')).href,
      config: { mode: 'lazy', browserExtension: false },
    }),
  ])
  await fixture.manager.disableAllPlugins()
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles).not.toContain(packageName)
})

it('does not enable the browser bundle or change user settings when applying a release', async () => {
  const fixture = desktop()
  staging.stageDesktopBrowserBundle(fixture.root, 'win32')
  seal(fixture)
  initProfile(fixture.manager.paths.profile, [...PROFILE_TEMPLATES.web!.bundles])
  const patch = join(fixture.manager.paths.profile, 'cordis.patch.yml')
  const disabled = '# Keep browser opt-in and user settings.\n- id: mcp-dsh-computer-use-win\n  disabled: true\n'
  writeFileSync(patch, disabled)
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles).not.toContain(packageName)
  expect(readFileSync(patch, 'utf8')).toBe(disabled)
})

it('anchors a selected bundle and its adapter to the runtime beside a profile-installed old copy', () => {
  const fixture = desktop()
  staging.stageDesktopBrowserBundle(fixture.root, 'win32')
  seal(fixture)
  initProfile(fixture.manager.paths.profile, [...PROFILE_TEMPLATES.web!.bundles, packageName])
  const old = writePackage(join(fixture.manager.paths.profile, 'node_modules'), packageName,
    { version: '0.6.5', dsh: { bundle: { patch: './old.yml' } } })
  writeFileSync(join(old, 'old.yml'), '[]\n')
  const loaded = loadProfileDirectory('dsh', fixture.manager.paths.profile, fixture.anchor)
  expect(loaded.skippedBundles).toEqual([])
  const bundle = loaded.layers.find(layer => layer.packageName === packageName)
  expect(bundle?.packageDir).toBe(join(fixture.modules, packageName))
  expect(bundle?.patches[0]?.insert).toContainEqual(expect.objectContaining({
    id: 'mcp-dsh-computer-use-win',
    name: pathToFileURL(join(fixture.modules, packageName, 'mcp', 'dsh-plugin.mjs')).href,
    config: { mode: 'lazy', browserExtension: false },
  }))
  writeFileSync(join(fixture.manager.paths.profile, 'cordis.patch.yml'),
    `- insert:\n    - id: mcp-dsh-computer-use-win\n      name: ${packageName}\n`)
  const overridden = loadProfileDirectory('dsh', fixture.manager.paths.profile, fixture.anchor)
  const entries = composeEntries([...overridden.layers.map(layer => layer.patches), overridden.patches])
  expect(entries.filter(entry => entry.id === 'mcp-dsh-computer-use-win').at(-1)?.name).toBe(packageName)
  expect(createRequire(join(fixture.manager.paths.profile, 'entry.cjs')).resolve(packageName)).toBe(join(old, 'index.js'))
})
