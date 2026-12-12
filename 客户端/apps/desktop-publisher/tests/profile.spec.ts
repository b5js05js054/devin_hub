/** The private publisher is booted by the supported dsh launcher, never another executable. */
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it, onTestFinished } from 'vitest'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../../../', import.meta.url))
const publisher = join(root, 'apps', 'desktop-publisher')

it('prints publisher help through a private dsh profile without opening credentials or publishing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-publisher-profile-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const home = join(directory, 'home')
  const profile = join(home, 'profiles', 'desktop-publisher')
  const link = join(profile, 'node_modules', '@deepseek-ai', 'dsh-desktop-publisher')
  await mkdir(dirname(link), { recursive: true })
  await symlink(publisher, link, process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop-publisher', private: true,
    dependencies: { '@deepseek-ai/dsh-desktop-publisher': '0.2.2-rc.7' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-desktop-publisher'] } },
  }))
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  const env: NodeJS.ProcessEnv = { DSH_HOME: home, TSX_TSCONFIG_PATH: join(root, 'tsconfig.base.json') }
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  const child = exec(process.execPath, [
    '--import', import.meta.resolve('tsx/esm'), join(root, 'apps', 'cli', 'src', 'bin.ts'),
    '--profile', 'desktop-publisher', '--help',
  ], { cwd: directory, env, timeout: 30_000, maxBuffer: 1024 * 1024 })
  onTestFinished(async () => { child.child.kill(); await child.catch(() => {}); })
  const result = await child
  expect(result.stdout).toContain('Usage: dsh --profile desktop-publisher')
  expect(result.stdout).toContain('--check')
  expect(result.stdout).toContain('--publish')
  expect(result.stdout).not.toContain('secret')
  await expect(readFile(join(directory, 'publication.jsonl'))).rejects.toMatchObject({ code: 'ENOENT' })
}, 45_000)

it('checks and publishes through the real launcher only after an exact explicit approval with a fake provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-publisher-profile-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const home = join(directory, 'home')
  const profile = join(home, 'profiles', 'desktop-publisher')
  const link = join(profile, 'node_modules', '@deepseek-ai', 'dsh-desktop-publisher')
  await mkdir(dirname(link), { recursive: true })
  await symlink(publisher, link, process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop-publisher', private: true,
    dependencies: { '@deepseek-ai/dsh-desktop-publisher': '0.2.2-rc.7' },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-desktop-publisher'] } },
  }))
  await writeFile(join(profile, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: 'fake-backend', name: new URL('./fixtures/fake-backend.ts', import.meta.url).href }] }]))
  const request = join(directory, 'request.json')
  await writeFile(request, JSON.stringify({ runId: '100', attempt: '1' }))
  const marker = join(directory, 'publication.jsonl')
  const env: NodeJS.ProcessEnv = { PUBLISHER_FIXTURE_MARKER: marker, DSH_HOME: home, TSX_TSCONFIG_PATH: join(root, 'tsconfig.base.json') }
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  const launch = (args: string[]) => {
    const child = exec(process.execPath, [
      '--import', import.meta.resolve('tsx/esm'), join(root, 'apps', 'cli', 'src', 'bin.ts'),
      '--profile', 'desktop-publisher', ...args,
    ], { cwd: directory, env, timeout: 30_000, maxBuffer: 1024 * 1024 })
    onTestFinished(async () => { child.child.kill(); await child.catch(() => {}); })
    return child
  }
  const checked = await launch(['--check', '--request', request])
  expect(JSON.parse(checked.stdout.trim())).toMatchObject({ approval: 'fixture-checked', identity: { version: '0.2.2-rc.7' } })
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(launch(['--publish', '--request', request, '--approval', 'stale'])).rejects.toMatchObject({ code: 1 })
  await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  const published = await launch(['--publish', '--request', request, '--approval', 'fixture-checked'])
  expect(JSON.parse(published.stdout.trim())).toEqual({ status: 'complete' })
  expect(await readFile(marker, 'utf8')).toBe('published\n')
}, 120_000)
