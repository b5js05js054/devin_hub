/** Run the built launcher and installed plugin using only a disposable profile and local package link. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFile, mkdtemp, mkdir, rm, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import test from 'node:test'

const exec = promisify(execFile)
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const example = join(repo, 'examples/ssh-workspace')
const bin = join(repo, 'apps/cli/lib/bin.js')

test('built dsh profile lists the configured workspace and requires a TTY before connecting', async t => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-profile-ssh-workspace-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const profile = join(home, 'profiles', 'ssh-workspace')
  const pkg = join(profile, 'node_modules/@deepseek-ai/dsh-ssh-workspace')
  await mkdir(dirname(pkg), { recursive: true })
  for (const file of ['package.json', 'cordis.patch.yml']) await copyFile(join(example, file), join(profile, file))
  await symlink(join(repo, 'packages/ssh/ssh-workspace'), pkg, 'junction')
  const env = { DSH_HOME: home, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, APPDATA: home, LOCALAPPDATA: home, TMPDIR: home, TEMP: home, TMP: home, PATH: dirname(process.execPath), ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) }
  const run = (...args) => exec(process.execPath, [bin, '--profile', 'ssh-workspace', ...args], { env, cwd: home, timeout: 25_000, windowsHide: true })
  const listed = await run('--list')
  assert.match(listed.stdout, /notes +Notes development +configured-notes-alias +\/srv\/projects\/notes/)
  assert.doesNotMatch(listed.stdout + listed.stderr, /ssh-helper|0000000000/)
  await assert.rejects(run(), failure => failure.code === 2 && failure.stdout.includes('interactive terminal'))
  const terminalFixture = fileURLToPath(new URL('./fixtures/profile-tty.mjs', import.meta.url))
  await exec(process.execPath, [terminalFixture, bin], { env, cwd: home, timeout: 35_000, windowsHide: true })
})
