/** Runtime resolution must find connector prerequisites from installed declarations, never devDependencies. */
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createRuntimeResolution, initProfile, loadProfileDirectory, readProfileManifest } from '../src/index.ts'

const repository = resolve(import.meta.dirname, '../../../..')
const apps = ['feishu', 'wecom', 'dingtalk', 'tencent-meeting', 'notion', 'tencent-docs', 'linear'] as const
interface Manifest {
  name: string; dependencies?: Record<string, string>; peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>; dsh?: { bundle?: { patch: string | string[] } }
}

/** Materialize only declared workspace runtime edges, with no workspace symlink, dev edge, or executable substitute. */
function installation(root: string, connector?: string) {
  const manifests = new Map<string, { path: string; data: Manifest }>()
  for (const relative of globSync(['packages/*/*/package.json', 'vendor/*/package.json'], { cwd: repository })) {
    const path = join(repository, relative)
    const data = JSON.parse(readFileSync(path, 'utf8')) as Manifest
    manifests.set(data.name, { path, data })
  }
  const appPath = join(repository, 'apps/cli/package.json')
  const app = JSON.parse(readFileSync(appPath, 'utf8')) as Manifest
  const dir = join(root, 'installation')
  mkdirSync(dir)
  cpSync(appPath, join(dir, 'package.json'))
  const queue = [app]
  const visited = new Set<string>()
  const stage = (name: string): void => {
    if (visited.has(name)) return
    visited.add(name)
    const source = manifests.get(name)
    if (source === undefined) return
    const target = join(dir, 'node_modules', name)
    mkdirSync(target, { recursive: true })
    cpSync(source.path, join(target, 'package.json'))
    const patches = source.data.dsh?.bundle?.patch
    for (const patch of patches === undefined ? [] : typeof patches === 'string' ? [patches] : patches) {
      const file = join(dirname(source.path), patch)
      if (existsSync(file)) cpSync(file, join(target, patch))
    }
    queue.push(source.data)
  }
  if (connector !== undefined) stage(connector)
  for (const data of queue) {
    for (const name of [...Object.keys(data.dependencies ?? {}), ...Object.keys(data.peerDependencies ?? {}),
      ...Object.keys(data.optionalDependencies ?? {})]) stage(name)
  }
  const profileDir = join(root, 'profiles', 'web')
  initProfile(profileDir, connector === undefined ? [] : [connector])
  if (connector !== undefined) {
    const profile = readProfileManifest('runtime-closure', profileDir)
    profile.dependencies = { [connector]: '0.2.2-rc.7' }
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify(profile))
    const local = join(profileDir, 'node_modules', connector)
    mkdirSync(local, { recursive: true })
    cpSync(join(dir, 'node_modules', connector), local, { recursive: true })
    // A connector is installed into the profile, not carried by the CLI.
    rmSync(join(dir, 'node_modules', connector), { recursive: true })
  }
  return { anchor: join(dir, 'package.json'), profileDir, modules: join(dir, 'node_modules') }
}

it.each(apps)('resolves separately installed %s and every actual supplier from runtime declarations', async (id) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-runtime-closure-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const connector = `@deepseek-ai/dsh-${id}`
  const { anchor, profileDir } = installation(root, connector)
  const profile = loadProfileDirectory('runtime-closure', profileDir, anchor)
  expect(profile.skippedBundles).toEqual([])
  const resolution = await createRuntimeResolution({ installAnchor: anchor, home: root, profile })
  const names = resolution.entries.map(entry => entry.name)
  expect(resolution.localPackageNames).toContain(connector)
  const required = id === 'notion' || id === 'tencent-docs' || id === 'linear'
    ? ['@deepseek-ai/dsh-mcp-manager', '@deepseek-ai/dsh-mcp-account', '@deepseek-ai/dsh-client-ui-connector-account',
        '@deepseek-ai/dsh-credentials-local', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-system-prompt']
    : ['@deepseek-ai/dsh-cli-account', '@deepseek-ai/dsh-skill', '@deepseek-ai/dsh-subprocess',
        '@deepseek-ai/dsh-client-ui-connector-account', '@deepseek-ai/dsh-system-prompt',
        ...id === 'wecom' || id === 'tencent-meeting' ? ['@deepseek-ai/dsh-upstream-skills'] : []]
  expect(names).toEqual(expect.arrayContaining(required))
  const cli = JSON.parse(readFileSync(anchor, 'utf8')) as Manifest
  for (const app of apps) expect(cli.dependencies).not.toHaveProperty(`@deepseek-ai/dsh-${app}`)
})

it('supplies shipped optional bundles from the CLI installation without selecting any of them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-optional-runtime-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const { anchor, profileDir } = installation(root)
  const profile = loadProfileDirectory('runtime-closure', profileDir, anchor)
  expect(profile.layers).toEqual([])
  const resolution = await createRuntimeResolution({ installAnchor: anchor, home: root, profile })
  const cli = JSON.parse(readFileSync(anchor, 'utf8')) as Manifest
  for (const name of [
    '@deepseek-ai/dsh-experimental-read-aloud-bundle', '@deepseek-ai/dsh-office-frame-forwarding-bundle',
    '@deepseek-ai/dsh-deepseek-chat-import', '@deepseek-ai/dsh-timeline',
    '@deepseek-ai/dsh-experimental-client-ui-connectors', '@deepseek-ai/dsh-experimental-cua-bundle',
    '@deepseek-ai/dsh-experimental-cua-mcp', '@deepseek-ai/dsh-experimental-liveshare',
  ]) {
    expect(cli.dependencies, `${name}: optional delivery requires a direct runtime dependency`).toHaveProperty(name)
    expect(resolution.entries.find(entry => entry.name === name), `${name}: installed runtime supplier`).toMatchObject({ scope: 'installation' })
  }
  expect(readProfileManifest('test', profileDir).dsh?.profile?.bundles).toEqual([])
})
