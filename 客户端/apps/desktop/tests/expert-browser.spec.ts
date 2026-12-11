import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeEntries, initProfile, loadProfileDirectory, PROFILE_TEMPLATES } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import { stageDesktopExpertBundle } from '../scripts/stage-expert-bundle.ts'
import { DesktopProjectManager } from '../src/project-manager.ts'
import { resolveDesktopPaths } from '../src/paths.ts'
import { writeDesktopRuntime } from '../src/runtime-tree.ts'
import { runtimeFixture, writePackage } from './runtime-fixture.ts'

it('an existing Desktop profile selects the installed expert browser even with an older local bundle', async () => {
  const home = await mkdtemp(join(tmpdir(), 'bailan-browser-upgrade-'))
  onTestFinished(() => rm(home, { recursive: true, force: true, maxRetries: 3 }))
  const root = join(home, 'application', 'dsh')
  const runtime = runtimeFixture(root)
  const name = stageDesktopExpertBundle(root)
  writeDesktopRuntime(root, runtime.release, [...runtime.sharedPackages.map(entry => entry.name), name])
  const manager = new DesktopProjectManager(resolveDesktopPaths(home), { dsh: root })
  const profile = manager.paths.profile
  initProfile(profile, [...PROFILE_TEMPLATES.web!.bundles, name])
  const stale = writePackage(join(profile, 'node_modules'), name, { dsh: { bundle: { patch: './bundle.yml' } } })
  await writeFile(join(stale, 'bundle.yml'), '[]\n')
  const userPatch = '# Local settings\n[]\n'
  await writeFile(join(profile, 'cordis.patch.yml'), userPatch)

  await manager.applyRelease()
  const loaded = loadProfileDirectory('dsh', profile, join(root, 'package.json'))
  expect(loaded.layers.find(layer => layer.packageName === name)?.packageDir).toBe(join(root, 'node_modules', name))
  const entries = composeEntries([...loaded.layers.map(layer => layer.patches), loaded.patches])
  expect(entries.find(row => row.id === 'preset-expert-orchestrator')?.config).toMatchObject({
    id: 'expert-orchestrator', plugins: expect.arrayContaining([expect.objectContaining({
      id: 'tool-browser', name: '@deepseek-ai/dsh-tool-browser', config: {
        headed: { __jsExpr: "process.platform === 'win32'" },
        unbound: { __jsExpr: "ctx.get('profileContext')?.name === 'desktop' ? 'refuse' : 'cli'" },
      },
    })]),
  })
  expect(await readFile(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(userPatch)
}, 30_000)

it('cold-resumes only the browser permission saved by the summon, including pre-browser records', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bailan-browser-resume-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const { readSummonPreset, saveSummonPreset, summonPresetKey } = await import(new URL(
    '../bundled-plugins/bailan-expert-orchestrator/lib/summon-preset.js', import.meta.url,
  ).href)
  const old = { persona: 'Review the form.', toolFilter: { deny: ['summon_expert'] }, expertName: 'generalist' }
  const oldKey = createHash('sha256').update(JSON.stringify({ v: 1, persona: old.persona, toolFilter: old.toolFilter })).digest('hex').slice(0, 16)
  const oldId = 'expert-orchestrator-summon-' + oldKey
  const directory = join(root, 'summon-presets')
  await mkdir(directory)
  await writeFile(join(directory, oldId + '.json'), JSON.stringify(old))
  const browserRow = expect.objectContaining({ id: 'tool-browser' })
  expect(readSummonPreset(root, oldId).plugins).not.toContainEqual(browserRow)

  const allowed = { ...old, browser: true }
  const bailan5Key = createHash('sha256').update(JSON.stringify({ v: 1, persona: old.persona, toolFilter: old.toolFilter, browser: true })).digest('hex').slice(0, 16)
  const newId = 'expert-orchestrator-summon-' + bailan5Key
  expect(summonPresetKey(allowed)).toBe(bailan5Key)
  await writeFile(join(directory, newId + '.json'), JSON.stringify(allowed))
  expect(readSummonPreset(root, newId).plugins).toContainEqual(expect.objectContaining({
    id: 'tool-browser', config: {
      headed: process.platform === 'win32',
      unbound: { __jsExpr: "ctx.get('profileContext')?.name === 'desktop' ? 'refuse' : 'cli'" },
    },
  }))
  saveSummonPreset(root, newId, allowed)
  expect(readSummonPreset(root, newId).plugins).toContainEqual(browserRow)
  await writeFile(join(directory, oldId + '.json'), JSON.stringify(allowed))
  expect(() => readSummonPreset(root, oldId)).toThrow('does not match its id')
})
