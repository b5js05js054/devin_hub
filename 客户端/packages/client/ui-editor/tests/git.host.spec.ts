import { access, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, openHost, signal } from './harness.host.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })

async function repository() {
  const host = await openHost({ gitTimeoutMs: 60_000 })
  cleanup.push(host.dispose)
  git(host.workspace, 'init', '--initial-branch=main')
  git(host.workspace, 'config', 'user.name', 'IDE fixture')
  git(host.workspace, 'config', 'user.email', 'ide@example.invalid')
  return host
}

describe('IDE Git read-only Host', () => {
  it('reports independent staged, unstaged and untracked metadata without changing repository state', async () => {
    const h = await repository()
    await writeFile(join(h.workspace, 'tracked.txt'), 'base\n')
    git(h.workspace, 'add', '--', 'tracked.txt')
    git(h.workspace, 'commit', '-m', 'fixture')
    await writeFile(join(h.workspace, 'tracked.txt'), 'staged\n')
    git(h.workspace, 'add', '--', 'tracked.txt')
    await writeFile(join(h.workspace, 'tracked.txt'), 'working\n')
    await writeFile(join(h.workspace, 'new.txt'), 'new\n')
    const before = git(h.workspace, '--no-optional-locks', 'status', '--porcelain=v1')
    expect(h.ctx.get('ideGit')).toBeDefined()
    const result = await h.ctx.ideGit.status(h.scope, signal())
    expect(result).toEqual({
      branch: 'main', detached: false, truncated: false,
      entries: [
        { path: 'tracked.txt', indexStatus: 'M', worktreeStatus: 'M', untracked: false },
        { path: 'new.txt', indexStatus: '?', worktreeStatus: '?', untracked: true },
      ],
    })
    expect(git(h.workspace, '--no-optional-locks', 'status', '--porcelain=v1')).toBe(before)
  }, 60_000)

  it('does not execute repository clean filters during status or saved-worktree diff', async () => {
    const h = await repository()
    await writeFile(join(h.workspace, '.gitattributes'), '*.txt filter=MixedCase -text\n')
    await writeFile(join(h.workspace, 'tracked.txt'), 'base\n')
    git(h.workspace, 'add', '--', '.gitattributes', 'tracked.txt')
    git(h.workspace, 'commit', '-m', 'filtered fixture')
    const marker = join(h.root, 'filter-executed')
    const script = join(h.root, 'filter.cjs')
    await writeFile(script, `const fs = require('node:fs'); fs.appendFileSync(${JSON.stringify(marker)}, 'executed'); process.stdout.write(fs.readFileSync(0));`)
    const quote = (value: string) => `'${value.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`
    git(h.workspace, 'config', 'filter.MixedCase.clean', `${quote(process.execPath)} ${quote(script)}`)
    git(h.workspace, 'config', 'filter.MixedCase.required', 'true')
    await writeFile(join(h.workspace, 'tracked.txt'), 'changed after filter configuration\n')
    const status = await h.ctx.ideGit.status(h.scope, signal())
    expect(status.entries).toEqual([{ path: 'tracked.txt', indexStatus: ' ', worktreeStatus: 'M', untracked: false }])
    await expect(access(marker)).rejects.toThrow()
    const diff = await h.ctx.ideGit.diff(h.scope, 'tracked.txt', false, signal())
    expect(diff.patch).toContain('+changed after filter configuration')
    await expect(access(marker)).rejects.toThrow()
  }, 90_000)

  it('returns distinct staged and worktree patches for a literal metacharacter filename', async () => {
    const h = await repository()
    const name = process.platform === 'win32' ? '[x] --literal.txt' : ':(glob)literal [x].txt'
    await writeFile(join(h.workspace, name), 'base\n')
    git(h.workspace, '--literal-pathspecs', 'add', '--', name)
    git(h.workspace, 'commit', '-m', 'fixture')
    await writeFile(join(h.workspace, name), 'staged\n')
    git(h.workspace, '--literal-pathspecs', 'add', '--', name)
    await writeFile(join(h.workspace, name), 'working\n')
    const staged = await h.ctx.ideGit.diff(h.scope, name, true, signal())
    const working = await h.ctx.ideGit.diff(h.scope, name, false, signal())
    expect(staged).toMatchObject({ path: name, staged: true, kind: 'text' })
    expect(staged.patch).toContain('+staged')
    expect(staged.patch).not.toContain('+working')
    expect(working.patch).toContain('+working')
    expect(working.patch).toContain('-staged')
  }, 60_000)
})
