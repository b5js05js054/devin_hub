import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { composeEntries, initProfile, loadProfileDirectory, PROFILE_TEMPLATES, readProfileManifest, writeProfileBundles } from '@deepseek-ai/dsh-app-boot'
import { stageDesktopPromptBundle } from '../scripts/stage-prompt-bundle.ts'
import { DesktopProjectManager } from '../src/project-manager.ts'
import { resolveDesktopPaths } from '../src/paths.ts'
import { verifyDesktopRuntime, writeDesktopRuntime } from '../src/runtime-tree.ts'
import { runtimeFixture, writePackage } from './runtime-fixture.ts'

const packageName = 'bailan-builtin-prompts'
const roots: string[] = []

function desktop() {
  const home = mkdtempSync(join(tmpdir(), 'bailan-prompts-'))
  roots.push(home)
  const root = join(home, 'application', 'dsh')
  const runtime = runtimeFixture(root)
  const manager = new DesktopProjectManager(resolveDesktopPaths(home), { dsh: root })
  return { home, root, runtime, manager, modules: join(root, 'node_modules'), anchor: join(root, 'package.json') }
}

function install(fixture: ReturnType<typeof desktop>) {
  const directory = writePackage(fixture.modules, packageName, { dsh: { bundle: { patch: './bundle.yml' } } })
  writeFileSync(join(directory, 'bundle.yml'), '- insert:\n    - id: builtin-prompts\n      name: ./index.js\n      config:\n        infiniteGen2Enabled: false\n        gptInstructEnabled: false\n')
  return writeDesktopRuntime(fixture.root, fixture.runtime.release,
    [...fixture.runtime.sharedPackages.map(entry => entry.name), packageName])
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('makes the two disabled prompt settings available in a new desktop profile', async () => {
  const fixture = desktop()
  install(fixture)
  await fixture.manager.applyRelease()
  const manifest = readProfileManifest('dsh', fixture.manager.paths.profile)
  expect(manifest.dsh?.profile?.bundles).toContain(packageName)
  expect(manifest.dependencies).not.toHaveProperty(packageName)
  const profile = loadProfileDirectory('dsh', fixture.manager.paths.profile, fixture.anchor)
  const entries = composeEntries([...profile.layers.map(layer => layer.patches), profile.patches])
  expect(entries.find(entry => entry.id === 'builtin-prompts')?.config).toEqual({
    infiniteGen2Enabled: false, gptInstructEnabled: false,
  })
})

it('adds the prompt settings once to an existing profile without changing user configuration', async () => {
  const fixture = desktop()
  install(fixture)
  initProfile(fixture.manager.paths.profile, [...PROFILE_TEMPLATES.web!.bundles, 'other-local-plugin'])
  const patch = join(fixture.manager.paths.profile, 'cordis.patch.yml')
  const userPatch = '# Keep user choices.\n- id: builtin-prompts\n  config:\n    infiniteGen2Enabled: true\n    gptInstructEnabled: false\n'
  writeFileSync(patch, userPatch)
  const lock = join(fixture.manager.paths.profile, 'pnpm-lock.yaml')
  writeFileSync(lock, 'lockfileVersion: 9.0\n')
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles).toContain(packageName)
  expect(readFileSync(patch, 'utf8')).toBe(userPatch)
  expect(readFileSync(lock, 'utf8')).toBe('lockfileVersion: 9.0\n')
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles?.filter(name => name === packageName)).toHaveLength(1)
})

it('leaves an explicit bundle removal and recovery disablement in place on later launches', async () => {
  const fixture = desktop()
  install(fixture)
  await fixture.manager.applyRelease()
  const manifest = readProfileManifest('dsh', fixture.manager.paths.profile)
  writeProfileBundles(fixture.manager.paths.profile, manifest, [...PROFILE_TEMPLATES.web!.bundles])
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles).not.toContain(packageName)

  const second = desktop()
  install(second)
  await second.manager.applyRelease()
  await second.manager.disableAllPlugins()
  await second.manager.applyRelease()
  expect(readProfileManifest('dsh', second.manager.paths.profile).dsh?.profile?.bundles).not.toContain(packageName)
})

it('keeps profiles unchanged when the runtime does not carry the optional prompt bundle', async () => {
  const fixture = desktop()
  await fixture.manager.applyRelease()
  expect(readProfileManifest('dsh', fixture.manager.paths.profile).dsh?.profile?.bundles).not.toContain(packageName)
})

it('ships self-contained prompt assets and verifies the relocated desktop runtime', async () => {
  const fixture = desktop()
  expect(stageDesktopPromptBundle(fixture.root)).toBe(packageName)
  const directory = join(fixture.modules, packageName)
  const readPackage = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    version: string
    files: string[]
    dsh: { workflowPresets: Record<string, string>; client: { inject: string[] } }
  }
  const sourceDir = resolve(import.meta.dirname, '../bundled-plugins', packageName)
  const sourceManifest = readPackage(sourceDir)
  const manifest = readPackage(directory)
  const anchor = JSON.parse(readFileSync(fixture.anchor, 'utf8')) as { dependencies: Record<string, string> }
  const metadata = JSON.parse(readFileSync(join(directory, 'dsh.plugin.json'), 'utf8')) as {
    id: string
    version: string
    permissions: string[]
  }
  expect(anchor.dependencies[packageName]).toBe(manifest.version)
  expect(metadata.id).toBe(packageName)
  expect(metadata.version).toBe(manifest.version)
  expect(metadata.permissions).toEqual(expect.arrayContaining(['只读预设查询', '会话输入框状态显示']))
  expect(manifest.dsh.client.inject).toEqual(expect.arrayContaining([
    '@deepseek-ai/dsh-client-ui-model-selection', '@deepseek-ai/dsh-client-ui-conversation',
  ]))
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'LICENSE', 'NOTICE']) {
    expect(existsSync(join(directory, file)), file).toBe(true)
  }
  const presets = [
    ['infinite-gen-2/infinite-gen-2.md', 'deepseek.md'],
    ['gpt-5.6-sol-v45/gpt-5.6-sol-unrestricted-v45.md', 'gpt-5.6-sol.md'],
    ['gpt-6-astra-v2-rc1/gpt-6-astra-v2-rc1.md', 'gpt-6-astra.md'],
    ['gpt-6.1-sol-v1-rc2/gpt-6.1-sol-v1-rc2.md', 'gpt-6.1-sol.md'],
  ] as const
  for (const [destination, source] of presets) {
    const expected = readFileSync(resolve(import.meta.dirname, '../resources/prompt-presets', source))
    const shipped = 'prompts/' + destination
    expect(sourceManifest.dsh.workflowPresets?.[destination]).toBe('../../resources/prompt-presets/' + source)
    expect(readFileSync(resolve(sourceDir, sourceManifest.dsh.workflowPresets[destination]!))).toEqual(expected)
    expect(manifest.dsh.workflowPresets[destination]).toBe('./' + shipped)
    expect(readFileSync(join(directory, shipped))).toEqual(expected)
    expect(manifest.files).toContain(shipped)
  }
  const descriptor = writeDesktopRuntime(fixture.root, fixture.runtime.release,
    [...fixture.runtime.sharedPackages.map(entry => entry.name), packageName])
  await expect(verifyDesktopRuntime(fixture.root, fixture.runtime.release.version)).resolves.toEqual(descriptor)
  const moved = join(fixture.home, 'relocated')
  renameSync(fixture.root, moved)
  await expect(verifyDesktopRuntime(moved, fixture.runtime.release.version)).resolves.toEqual(descriptor)
})
