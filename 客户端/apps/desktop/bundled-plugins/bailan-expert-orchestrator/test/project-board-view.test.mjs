import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../skills/expert-orchestration/tools/taskboard.py', import.meta.url))
const python = process.env.DSH_EXPERT_ORCHESTRATOR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

function run(cwd, board, args) {
  return JSON.parse(execFileSync(python, ['-I', '-X', 'utf8', script, '--board', board, '--json', ...args], { cwd, encoding: 'utf8', timeout: 8000 }))
}

test('shows the selected board revision from events without changing a stale view, an unfinished event or a lock', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'expert-project-view-'))
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 5 }))
  const dir = join(cwd, '.expert-taskboards')
  await mkdir(dir)
  const first = join(dir, 'alpha.json')
  const second = join(dir, 'beta.json')
  run(cwd, first, ['create', 'Alpha document'])
  run(cwd, second, ['create', 'Beta release'])
  const log = first + '.events.jsonl'
  await unlink(first + '.lock')
  await writeFile(first, 'stale local view')
  await appendFile(log, '{"unfinished":')
  const before = await readFile(log)
  const names = await readdir(dir)
  const a = run(cwd, first, ['panel'])
  const b = run(cwd, second, ['panel'])
  assert.equal(a.revision, 1)
  assert.equal(a.data.tasks[0].id, 'T1')
  assert.equal(b.data.tasks[0].id, 'T1')
  assert.equal(a.data.tasks[0].title, 'Alpha document')
  assert.equal(b.data.tasks[0].title, 'Beta release')
  assert.deepEqual(await readdir(dir), names)
  assert.equal(await readFile(first, 'utf8'), 'stale local view')
  assert.deepEqual(await readFile(log), before)
})
