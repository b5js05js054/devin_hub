import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { git, openHost, signal } from '../harness.host.ts'

async function repository() {
  const host = await openHost({ gitTimeoutMs: 60_000 })
  onTestFinished(host.dispose)
  const { workspace } = host
  git(workspace, 'init', '--initial-branch=feature/local')
  git(workspace, 'config', 'user.name', 'Review fixture')
  git(workspace, 'config', 'user.email', 'review@example.invalid')
  await writeFile(join(workspace, 'tracked.txt'), 'base\n')
  git(workspace, 'add', '--', 'tracked.txt')
  git(workspace, 'commit', '-qm', 'base')
  return host
}

it('reviews and stages only the selected saved file and consumes the confirmation once', async () => {
  const h = await repository()
  const name = '-new [1].txt'
  await writeFile(join(h.workspace, name), 'selected\n')
  await writeFile(join(h.workspace, 'other.txt'), 'unrelated\n')
  const api = h.ctx.ideGit
  expect(typeof api.preview).toBe('function')
  const preview = await api.preview(h.scope, { kind: 'stage', paths: [name] }, signal())
  expect(preview.paths).toEqual([name])
  expect(preview.patch).toContain('+selected')
  expect(git(h.workspace, 'diff', '--cached', '--name-only')).toBe('')
  await api.confirm(h.scope, preview.id, signal())
  expect(git(h.workspace, 'diff', '--cached', '--name-only').trim()).toBe(name)
  expect(await readFile(join(h.workspace, 'other.txt'), 'utf8')).toBe('unrelated\n')
  await expect(api.confirm(h.scope, preview.id, signal())).rejects.toMatchObject({ code: 'ide-git/review-expired' })
}, 90_000)

it('commits selected index bytes while preserving another staged file and newer saved edits', async () => {
  const h = await repository()
  const original = git(h.workspace, 'rev-parse', 'HEAD').trim()
  await writeFile(join(h.workspace, 'tracked.txt'), 'selected index\n')
  await writeFile(join(h.workspace, 'other.txt'), 'already staged\n')
  git(h.workspace, 'add', '--', 'tracked.txt', 'other.txt')
  await writeFile(join(h.workspace, 'tracked.txt'), 'my later edit\n')
  const proposal = await h.ctx.ideGit.preview(h.scope, { kind: 'commit', paths: ['tracked.txt'], message: 'Selected only' }, signal())
  expect(proposal.patch).toContain('+selected index')
  expect(proposal.patch).not.toContain('already staged')
  expect(git(h.workspace, 'rev-parse', 'HEAD').trim()).toBe(original)
  const result = await h.ctx.ideGit.confirm(h.scope, proposal.id, signal())
  expect(result.commit).toBe(git(h.workspace, 'rev-parse', 'HEAD').trim())
  expect(git(h.workspace, 'show', 'HEAD:tracked.txt')).toBe('selected index\n')
  expect(git(h.workspace, 'log', '-1', '--format=%s').trim()).toBe('Selected only')
  expect(git(h.workspace, 'diff', '--cached', '--name-only').trim()).toBe('other.txt')
  expect(await readFile(join(h.workspace, 'tracked.txt'), 'utf8')).toBe('my later edit\n')
}, 90_000)

it('creates a local ref without switching and switches only on separate confirmation', async () => {
  const h = await repository()
  const api = h.ctx.ideGit
  const create = await api.preview(h.scope, { kind: 'create-branch', branch: 'feature/second' }, signal())
  expect(git(h.workspace, 'branch', '--list', 'feature/second')).toBe('')
  await api.confirm(h.scope, create.id, signal())
  expect(git(h.workspace, 'branch', '--show-current').trim()).toBe('feature/local')
  const move = await api.preview(h.scope, { kind: 'switch-branch', branch: 'feature/second' }, signal())
  await api.confirm(h.scope, move.id, signal())
  expect(git(h.workspace, 'branch', '--show-current').trim()).toBe('feature/second')
}, 90_000)
