import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { pythonTool } from './python-tool.js'
import { remoteService } from './remote-service.js'

const run = promisify(execFile)
const script = fileURLToPath(new URL('../skills/expert-orchestration/tools/taskboard.py', import.meta.url))
const legacy = '.expert-taskboard.json'
const group = '.expert-taskboards'
const events = '.events.jsonl'
const boardLimit = 128

function fail(reason) {
  throw new Error('project-boards/' + reason)
}

async function boardDirectory(ctx, sessionId) {
  if (ctx.invocation && ctx.invocation.peer?.principal?.kind !== 'owner') fail('access')
  const session = ctx.get('sessions')?.get(sessionId)
  const fs = ctx.get('fs')
  const signal = ctx.invocation?.signal
  const cwd = session && (ctx.get('workingDirectory')?.get(session) ?? session.header.cwd)
  const policy = session && ctx.get('sandboxPolicy')?.resolve({ session })
  if (!fs || !policy?.workspaceRoot || !cwd || !isAbsolute(cwd) || fs.processPathFromHostPath(cwd) !== cwd) fail('unavailable')
  const directory = await fs.resolve(cwd, { signal })
  if (!fs.contains(await fs.resolve(policy.workspaceRoot, { signal }), directory)) fail('access')
  return { cwd, fs, directory, signal }
}

async function inventory({ fs, cwd, directory, signal }) {
  const boards = new Set()
  for (const suffix of ['', events]) {
    if ((await fs.lstat(join(cwd, legacy + suffix), undefined, signal))?.type === 'file') boards.add(legacy)
  }
  const path = join(cwd, group)
  const info = await fs.lstat(path, undefined, signal)
  if (!info) return [...boards]
  const dir = await fs.resolve(path, { signal })
  if (info.type !== 'directory' || !fs.contains(directory, dir)) fail('unsafe')
  for (const file of await fs.listDir(dir, signal)) {
    if (file.type !== 'file' || !fs.contains(dir, file.target)) continue
    const name = file.name.endsWith(events) ? file.name.slice(0, -events.length) : file.name
    if (name.length <= 240 && name.endsWith('.json') && !/[\\/\x00-\x1f\x7f]/u.test(name)) boards.add(group + '/' + name)
  }
  return [...boards].sort()
}

/** Read the selected board through the shipped taskboard event reader, scoped to the requested session's local workspace. */
export default remoteService('expertBoards', {
  async list(sessionId) {
    const boards = await inventory(await boardDirectory(this.ctx, sessionId))
    return { boards: boards.slice(0, boardLimit), total: boards.length }
  },
  async snapshot(sessionId, board) {
    const scope = await boardDirectory(this.ctx, sessionId)
    if (!(await inventory(scope)).includes(board)) fail('missing')
    const { cwd, fs, directory, signal } = scope
    const path = join(cwd, board)
    for (const file of [path, path + events]) {
      const info = await fs.lstat(file, undefined, signal)
      if (info && (info.type !== 'file' || !fs.contains(directory, await fs.resolve(file, { signal })))) fail('unsafe')
      if (info?.size > 16 * 1024 * 1024) fail('large')
    }
    const python = pythonTool(script)
    let output
    try {
      output = await run(python.command, ['-I', '-X', 'utf8', python.path, '--board', path, '--json', 'panel'], { cwd, signal, windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 })
    } catch (error) {
      if (error.name === 'AbortError') throw error
      fail(error.code === 'ENOENT' ? 'python' : 'unreadable')
    }
    const result = JSON.parse(output.stdout)
    if (result.ok !== true || result.cmd !== 'panel' || !Array.isArray(result.data?.tasks)) fail('unreadable')
    return { board, revision: result.revision, total: result.data.total, tasks: result.data.tasks }
  },
})
