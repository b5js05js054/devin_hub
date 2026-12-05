import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { git, openHost, signal } from '../harness.host.ts'
import type { GitReviewRequest } from '../../src/host/types.ts'

async function world() {
  const h = await openHost({ gitTimeoutMs: 90_000 })
  onTestFinished(h.dispose)
  git(h.workspace, 'init', '--initial-branch=topic')
  git(h.workspace, 'config', 'user.name', 'Git test')
  git(h.workspace, 'config', 'user.email', 'ide@example.invalid')
  git(h.workspace, 'commit', '--allow-empty', '-qm', 'initial')
  const file = join(h.workspace, 'draft.txt')
  await writeFile(file, 'saved\n')
  const api = h.ctx.ideGit
  const preview = (request: GitReviewRequest = { kind: 'stage', paths: ['draft.txt'] }) => api.preview(h.scope, request, signal())
  const confirm = (id: string) => api.confirm(h.scope, id, signal())
  return { ...h, file, api, preview, confirm }
}

it('invalidates a review after a same-status file edit, a different index or another HEAD', async () => {
  const h = await world()
  for (const change of ['file', 'index', 'head']) {
    const p = await h.preview()
    if (change === 'file') await writeFile(h.file, 'other saved version\n')
    else if (change === 'index') {
      await writeFile(join(h.workspace, 'outside-selection.txt'), 'pre-staged\n')
      git(h.workspace, 'add', '--', 'outside-selection.txt')
    } else git(h.workspace, 'commit', '-qm', 'other writer')
    await expect(h.confirm(p.id)).rejects.toMatchObject({ code: 'ide-git/review-stale' })
    expect(git(h.workspace, 'diff', '--cached', '--name-only')).not.toContain('draft.txt')
  }
}, 150_000)

it('requires the same authorized Session and a still-active, uncancelled review', async () => {
  const h = await world()
  const p = await h.preview()
  const other = SessionId('different-owner-session')
  h.ctx.sessions.create(other, { meta: { cwd: h.workspace } })
  await expect(h.api.confirm({ sessionId: other, workspaceRoot: h.workspace }, p.id, signal())).rejects.toMatchObject({ code: 'ide-git/review-expired' })
  expect(typeof h.api.cancelReview).toBe('function')
  await h.api.cancelReview(h.scope, p.id, signal())
  await expect(h.confirm(p.id)).rejects.toMatchObject({ code: 'ide-git/review-expired' })
  const next = await h.preview()
  setSandboxMode(h.ctx.sessions.get(h.scope.sessionId)!, 'read-only')
  await expect(h.confirm(next.id)).rejects.toMatchObject({ code: 'ide-host/denied' })
  await expect(h.preview()).rejects.toMatchObject({ code: 'ide-host/denied' })
  expect(git(h.workspace, 'diff', '--cached', '--name-only')).toBe('')
}, 90_000)

it('expires the confirmation at its deadline without changing the index', async () => {
  const h = await world()
  const proposal = await h.preview()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000)
  try {
    await expect(h.confirm(proposal.id)).rejects.toMatchObject({ code: 'ide-git/review-expired' })
  } finally {
    clock.mockRestore()
  }
  expect(git(h.workspace, 'diff', '--cached', '--name-only')).toBe('')
}, 90_000)

it('refuses protected or ambiguous branches, directory selections, aliases, and a parent repository', async () => {
  const h = await world()
  for (const branch of ['-f', 'HEAD', 'other..point', 'main', 'production/live']) {
    await expect(h.preview({ kind: 'create-branch', branch })).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  }
  for (const path of ['../draft.txt', '.git/index', '.', '/absolute', 'a\\b']) {
    await expect(h.preview({ kind: 'stage', paths: [path] })).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  }
  await mkdir(join(h.workspace, 'inside'))
  await symlink(h.root, join(h.workspace, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(h.preview({ kind: 'stage', paths: ['alias/file.txt'] })).rejects.toBeDefined()
  await expect(h.preview({ kind: 'stage', paths: ['inside'] })).rejects.toBeDefined()
  const child = SessionId('nested-workspace')
  const sub = join(h.workspace, 'inside')
  h.ctx.sessions.create(child, { meta: { cwd: sub } })
  await expect(h.api.preview({ sessionId: child, workspaceRoot: sub }, { kind: 'create-branch', branch: 'child' }, signal())).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  expect(await readFile(h.file, 'utf8')).toBe('saved\n')
}, 90_000)

it('refuses linked Git metadata before issuing a review', async () => {
  const h = await world()
  const elsewhere = join(h.root, 'other-metadata')
  await mkdir(elsewhere)
  await symlink(elsewhere, join(h.workspace, '.git', 'refs', 'heads', 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(h.preview()).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
}, 90_000)

it('refuses an ignored file that already occupies a reviewed branch destination', async () => {
  const h = await world()
  git(h.workspace, 'switch', '-c', 'with-draft')
  git(h.workspace, 'add', '--', 'draft.txt')
  git(h.workspace, 'commit', '-qm', 'target tracks the draft')
  git(h.workspace, 'switch', 'topic')
  await writeFile(join(h.workspace, '.git', 'info', 'exclude'), 'draft.txt\n')
  await writeFile(h.file, 'private draft\n')
  await expect(h.preview({ kind: 'switch-branch', branch: 'with-draft' })).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  expect(await readFile(h.file, 'utf8')).toBe('private draft\n')
}, 90_000)


it('requires direct local branch references for a switch', async () => {
  const h = await world()
  git(h.workspace, 'add', '--', 'draft.txt')
  git(h.workspace, 'commit', '-qm', 'saved draft')
  git(h.workspace, 'symbolic-ref', 'refs/heads/alias', 'refs/heads/topic')
  await expect(h.preview({ kind: 'switch-branch', branch: 'alias' })).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  expect(git(h.workspace, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('topic')
}, 90_000)

it('declines a checkout when the changed binary content cannot be reviewed', async () => {
  const h = await world()
  git(h.workspace, 'add', '--', 'draft.txt')
  git(h.workspace, 'commit', '-qm', 'saved draft')
  git(h.workspace, 'switch', '-qc', 'media')
  await writeFile(join(h.workspace, 'sample.bin'), Uint8Array.of(0, 1, 2))
  git(h.workspace, 'add', '--', 'sample.bin')
  git(h.workspace, 'commit', '-qm', 'binary sample')
  git(h.workspace, 'switch', '-q', 'topic')
  await expect(h.preview({ kind: 'switch-branch', branch: 'media' })).rejects.toMatchObject({ code: 'ide-git/review-blocked' })
  expect(git(h.workspace, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('topic')
}, 90_000)

