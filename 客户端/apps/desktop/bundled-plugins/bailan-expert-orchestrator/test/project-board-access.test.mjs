import assert from 'node:assert/strict'
import test from 'node:test'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { lstat, mkdtemp, mkdir, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import ProjectBoards from '../lib/project-boards.js'

async function host(t) {
  const root = await mkdtemp(join(tmpdir(), 'board-remote-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const cwd = join(root, 'workspace')
  const outside = join(root, 'other')
  await mkdir(cwd)
  await mkdir(outside)
  const group = join(cwd, '.expert-taskboards')
  const session = { header: { cwd } }
  const services = {
    sessions: { get: id => id === 'selected' ? session : undefined },
    sandboxPolicy: { resolve: () => ({ workspaceRoot: cwd }) },
    fs: {
      processPathFromHostPath: path => resolve(path),
      resolve: path => realpath(path),
      contains(parent, child) {
        const delta = relative(parent, child)
        return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep)
      },
      async lstat(path) {
        try {
          const info = await lstat(path)
          return { type: info.isSymbolicLink() ? 'symlink' : info.isFile() ? 'file' : 'directory', size: info.size }
        } catch (error) { if (error.code !== 'ENOENT') throw error }
      },
      async listDir(path) {
        const entries = await readdir(path, { withFileTypes: true })
        return Promise.all(entries.map(async entry => ({ name: entry.name,
          type: entry.isSymbolicLink() ? 'symlink' : entry.isFile() ? 'file' : 'directory',
          target: await realpath(join(path, entry.name)),
        })))
      },
    },
  }
  const ctx = { invocation: { peer: { principal: { kind: 'owner' } } }, get: name => services[name] }
  return { group, outside, session, ctx,
    list: id => ProjectBoards.prototype.list.call({ ctx }, id),
    snapshot: path => ProjectBoards.prototype.snapshot.call({ ctx }, 'selected', path),
  }
}

test('requires the owner, a live session and a local workspace in its policy', async t => {
  const view = await host(t)
  view.ctx.invocation.peer.principal.kind = 'viewer'
  await assert.rejects(view.list('selected'), /project-boards\/access/)
  view.ctx.invocation.peer.principal.kind = 'owner'
  await assert.rejects(view.list('closed'), /project-boards\/unavailable/)
  view.session.header.cwd = view.outside
  await assert.rejects(view.list('selected'), /project-boards\/access/)
})

test('requires an inventoried board and rejects a linked board directory', async t => {
  const view = await host(t)
  await writeFile(join(view.outside, 'board.json'), '{}')
  await assert.rejects(view.snapshot('../other/board.json'), /project-boards\/missing/)
  await symlink(view.outside, view.group, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(view.list('selected'), /project-boards\/unsafe/)
})

test('rejects an oversized board before starting the reader', async t => {
  const view = await host(t)
  await mkdir(view.group)
  await writeFile(join(view.group, 'large.json'), Buffer.alloc(16 * 1024 * 1024 + 1))
  await assert.rejects(view.snapshot('.expert-taskboards/large.json'), /project-boards\/large/)
})

test('rejects a linked sidecar even when the selected board is a regular file', async t => {
  const view = await host(t)
  await mkdir(view.group)
  await writeFile(join(view.group, 'report.json'), '{}')
  await symlink(view.outside, join(view.group, 'report.json.events.jsonl'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.deepEqual(await view.list('selected'), { boards: ['.expert-taskboards/report.json'], total: 1 })
  await assert.rejects(view.snapshot('.expert-taskboards/report.json'), /project-boards\/unsafe/)
})
