/** Installed optional runtime edges participate in profile resolution; absent packages remain optional. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createRuntimeResolution, initProfile, loadProfileDirectory } from '../src/index.ts'

function fixture(present: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-optional-resolution-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const installation = join(root, 'installation')
  const hostName = '@fixture/installed-optional'
  const profileName = '@fixture/profile-optional'
  const bundleName = '@fixture/selected-bundle'
  mkdirSync(installation)
  const anchor = join(installation, 'package.json')
  writeFileSync(anchor, JSON.stringify({ name: 'installation', optionalDependencies: { [hostName]: '1' } }))
  const dir = join(root, 'profiles', 'web')
  initProfile(dir, [bundleName])
  const bundle = join(dir, 'node_modules', bundleName)
  mkdirSync(bundle, { recursive: true })
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: bundleName,
    optionalDependencies: { [profileName]: '1' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(bundle, 'cordis.patch.yml'), '[]\n')
  const optional = (parent: string, name: string) => {
    const path = join(parent, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
    return path
  }
  const host = present ? optional(installation, hostName) : undefined
  if (present) optional(dir, profileName)
  return { root, anchor, dir, host, hostName, profileName, bundleName }
}

it('supplies installed optional packages from both the installation and the selected bundle', async () => {
  const { root, anchor, dir, hostName, profileName } = fixture(true)
  const profile = loadProfileDirectory('optional-resolution', dir, anchor)
  const resolution = await createRuntimeResolution({ installAnchor: anchor, home: root, profile })
  expect(resolution.entries.find(entry => entry.name === hostName)).toMatchObject({ scope: 'installation', version: '1.0.0' })
  expect(resolution.entries.find(entry => entry.name === profileName)).toMatchObject({ scope: 'profile', version: '1.0.0' })
})

it('keeps the selected bundle usable when its optional packages were not installed', async () => {
  const { root, anchor, dir, hostName, profileName, bundleName } = fixture(false)
  const profile = loadProfileDirectory('optional-resolution', dir, anchor)
  expect(profile.skippedBundles).toEqual([])
  expect(profile.layers.map(layer => layer.packageName)).toEqual([bundleName])
  const resolution = await createRuntimeResolution({ installAnchor: anchor, home: root, profile })
  expect(resolution.entries.some(entry => entry.name === hostName || entry.name === profileName)).toBe(false)
})

it('rejects a malformed installed optional manifest rather than treating it as absent', async () => {
  const { root, anchor, dir, host } = fixture(true)
  if (host === undefined) throw new Error('The optional package fixture is absent')
  writeFileSync(join(host, 'package.json'), '{ invalid JSON')
  const profile = loadProfileDirectory('optional-resolution', dir, anchor)
  await expect(createRuntimeResolution({ installAnchor: anchor, home: root, profile })).rejects.toThrow(SyntaxError)
})
