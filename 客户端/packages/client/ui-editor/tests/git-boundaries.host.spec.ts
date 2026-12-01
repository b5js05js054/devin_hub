import { symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import type { Config } from '../src/index.ts'
import { git, openHost, signal } from './harness.host.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); vi.restoreAllMocks() })
async function host(config: Partial<Config> = {}) {
  const h = await openHost({ gitTimeoutMs: 60_000, ...config })
  cleanup.push(h.dispose)
  return h
}

describe('IDE Git isolation and bounds', () => {
  it('never includes siblings from a parent repository, and rejects outside files and directory symlinks', async () => {
    const h = await host()
    git(h.root, 'init', '--initial-branch=parent')
    await writeFile(join(h.root, 'outside-secret.txt'), 'secret\n')
    await writeFile(join(h.workspace, 'inside.txt'), 'inside\n')
    await symlink(h.root, join(h.workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    const status = await h.ctx.ideGit.status(h.scope, signal())
    expect(status.branch).toBe('parent')
    expect(status.entries).toEqual([{ path: 'inside.txt', indexStatus: '?', worktreeStatus: '?', untracked: true }])
    expect(JSON.stringify(status)).not.toContain('outside-secret')
    const spawn = vi.spyOn(h.ctx.subprocess, 'spawn')
    await expect(h.ctx.ideGit.diff(h.scope, '../outside-secret.txt', false, signal())).rejects.toMatchObject({ code: 'ide-host/outside-workspace' })
    await expect(h.ctx.ideGit.diff(h.scope, 'escape/outside-secret.txt', false, signal())).rejects.toMatchObject({ code: 'ide-host/outside-workspace' })
    expect(spawn).not.toHaveBeenCalled()
  }, 90_000)

  it('distinguishes missing executable, non-repository and missing live Session without launching unsafe retries', async () => {
    const missing = await host({ gitExecutable: 'dsh-ide-git-deliberately-missing' })
    await expect(missing.ctx.ideGit.status(missing.scope, signal())).rejects.toMatchObject({ code: 'ide-git/unavailable' })
    const h = await host()
    await expect(h.ctx.ideGit.status(h.scope, signal())).rejects.toMatchObject({ code: 'ide-git/not-repository' })
    const spawn = vi.spyOn(h.ctx.subprocess, 'spawn')
    vi.spyOn(h.ctx.sessions, 'get').mockReturnValue(undefined)
    await expect(h.ctx.ideGit.status(h.scope, signal())).rejects.toMatchObject({ code: 'ide-git/session-unavailable' })
    expect(spawn).not.toHaveBeenCalled()
  }, 90_000)

  it('fails closed when a confined Session has no sandbox provider and preserves filesystem denials', async () => {
    const h = await host()
    const session = h.ctx.sessions.get(h.scope.sessionId)!
    setSandboxMode(session, 'read-only')
    const spawn = vi.spyOn(h.ctx.subprocess, 'spawn')
    await expect(h.ctx.ideGit.status(h.scope, signal())).rejects.toMatchObject({ code: 'ide-host/denied', details: { sourceCode: 'SANDBOX_UNAVAILABLE' } })
    expect(spawn).not.toHaveBeenCalled()
    vi.spyOn(h.ctx.fs, 'resolve').mockRejectedValue(Object.assign(new Error('private denied'), { code: 'FS_PERMISSION_DENIED' }))
    await expect(h.ctx.ideGit.status(h.scope, signal())).rejects.toMatchObject({ code: 'ide-host/denied', details: { sourceCode: 'FS_PERMISSION_DENIED' } })
  }, 30_000)

  it('uses explicit byte and item caps, including the complete result wrapper', async () => {
    const h = await host({ gitMaxEntries: 1, gitMaxResultBytes: 256 })
    git(h.workspace, 'init')
    await writeFile(join(h.workspace, '一.txt'), 'one')
    await writeFile(join(h.workspace, '二.txt'), 'two')
    const status = await h.ctx.ideGit.status(h.scope, signal())
    expect(status.entries).toHaveLength(1)
    expect(status.truncated).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThanOrEqual(256)
    const tiny = await host({ gitMaxResultBytes: 1 })
    git(tiny.workspace, 'init')
    await expect(tiny.ctx.ideGit.status(tiny.scope, signal())).rejects.toMatchObject({ code: 'ide-host/too-large', details: { limit: 1 } })
    const output = await host({ gitMaxOutputBytes: 1 })
    git(output.workspace, 'init')
    await expect(output.ctx.ideGit.status(output.scope, signal())).rejects.toMatchObject({ code: 'ide-host/too-large', details: { limit: 1 } })
  }, 120_000)

  it('cancels before I/O and times out executable lookup without starting a child', async () => {
    const h = await host({ gitTimeoutMs: 50 })
    const spawn = vi.spyOn(h.ctx.subprocess, 'spawn')
    const controller = new AbortController()
    controller.abort()
    await expect(h.ctx.ideGit.status(h.scope, controller.signal)).rejects.toMatchObject({ code: 'gateway/cancelled' })
    vi.spyOn(h.ctx.subprocess, 'resolveExecutable').mockImplementation(async (_command, _env, signal) => {
      await new Promise<void>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) })
      return 'never'
    })
    await expect(h.ctx.ideGit.status(h.scope, signal())).rejects.toMatchObject({ code: 'ide-host/timeout' })
    expect(spawn).not.toHaveBeenCalled()
  }, 30_000)
})
