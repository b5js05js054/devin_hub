import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const taskboard = fileURLToPath(new URL('../skills/expert-orchestration/tools/taskboard.py', import.meta.url))
const python = process.env.DSH_EXPERT_ORCHESTRATOR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const timeoutMs = 8_000

// Only pause/observe the existing seams. CLI dispatch, CAS, locking and event writes stay real.
const worker = String.raw`
import contextlib, errno, importlib.util, json, os, sys
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
source, board, mode, *command = sys.argv[1:]
spec = importlib.util.spec_from_file_location('taskboard', source)
tb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tb)

def mark(name, **fields):
    print(json.dumps({'marker': name, **fields}), flush=True)

def release():
    if sys.stdin.readline().strip() != 'release':
        raise RuntimeError('parent did not release the worker')

def native_busy(path):
    with open(path + '.lock', 'a+b', buffering=0) as f:
        f.seek(0)
        if os.name == 'nt':
            import msvcrt
            try:
                msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                if error.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                    raise
                return True
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            try:
                fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
    return False

if mode == 'no-backend':
    tb.fcntl = None
    tb.msvcrt = None
elif mode == 'claim-held':
    original_check = tb.check_revision
    def check(a, data):
        original_check(a, data)
        mark('held')
        release()
    tb.check_revision = check
elif mode == 'claim-waiter':
    original_lock = tb.board_lock
    @contextlib.contextmanager
    def observed_lock(path):
        mark('started')
        mark('attempted', busy=native_busy(path))
        with original_lock(path):
            yield
    tb.board_lock = observed_lock
elif mode == 'hold':
    with tb.board_lock(board):
        mark('held')
        release()
    mark('released')
    release()  # Stay alive so the test distinguishes unlock from process-exit cleanup.
    sys.exit(0)

sys.argv = [source, '--board', board, '--json', *command]
tb.main()
`

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'expert-taskboard-lock-'))
  const children = []
  t.after(async () => {
    for (const child of children) {
      if (child.process.exitCode === null && child.process.signalCode === null) child.process.kill('SIGKILL')
    }
    await Promise.all(children.map(child => child.done))
    rmSync(root, { recursive: true, force: true })
  })

  function start(board, mode, args = [], overrides = {}) {
    const env = { ...process.env, DSH_EXPERT_TOOL_BUDGET: '0', ...overrides }
    if (!Object.hasOwn(overrides, 'TASKBOARD_DISABLE_FLOCK')) delete env.TASKBOARD_DISABLE_FLOCK
    const proc = spawn(python, ['-I', '-B', '-u', '-c', worker, taskboard, board, mode, ...args], {
      cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'],
    })
    const messages = []
    const waiting = []
    let stdout = '', stderr = '', pending = '', closed = false, timedOut = false, launchError
    const timer = setTimeout(() => { timedOut = true; proc.kill('SIGKILL') }, timeoutMs)
    proc.stdout.setEncoding('utf8')
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', chunk => { stderr += chunk })
    proc.stdout.on('data', chunk => {
      stdout += chunk
      pending += chunk
      const lines = pending.split(/\r?\n/u)
      pending = lines.pop()
      for (const line of lines) {
        if (!line.trim()) continue
        const message = JSON.parse(line)
        messages.push(message)
        for (const waiter of [...waiting]) {
          if (message.marker !== waiter.name) continue
          waiting.splice(waiting.indexOf(waiter), 1)
          waiter.resolve(message)
        }
      }
    })
    proc.on('error', error => { launchError = error.message })
    const done = new Promise(resolve => proc.on('close', (code, signal) => {
      clearTimeout(timer)
      closed = true
      for (const waiter of waiting) waiter.reject(new Error(`Missing ${waiter.name}: ${stdout} ${stderr} ${launchError ?? ''}`))
      resolve({ code, signal, timedOut, stdout, stderr, launchError, messages })
    }))
    const child = {
      process: proc, done,
      marker(name) {
        const message = messages.find(message => message.marker === name)
        if (message) return Promise.resolve(message)
        if (closed) return Promise.reject(new Error(`Missing ${name}: ${stdout} ${stderr}`))
        return new Promise((resolve, reject) => waiting.push({ name, resolve, reject }))
      },
      release() { proc.stdin.write('release\n') },
    }
    // Killing a paused child during cleanup can close stdin before a pending release.
    proc.stdin.on('error', error => { if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') throw error })
    children.push(child)
    return child
  }

  async function command(board, ...args) {
    return envelope(await start(board, 'cli', args).done)
  }

  async function create(name = 'board.json') {
    const board = join(root, name)
    const created = await command(board, 'create', 'Implementation')
    assert.equal(created.ok, true)
    return { board, revision: created.revision }
  }

  return { root, start, command, create }
}

function envelope(result) {
  assert.equal(result.timedOut, false, `Python worker timed out: ${JSON.stringify(result)}`)
  assert.equal(result.launchError, undefined)
  const values = result.messages.filter(message => typeof message.ok === 'boolean')
  assert.equal(values.length, 1, JSON.stringify(result))
  assert.equal(result.code, values[0].ok ? 0 : 1, JSON.stringify(result))
  assert.equal(result.stderr, '', JSON.stringify(result))
  return values[0]
}

function claims(board) {
  return readFileSync(board + '.events.jsonl', 'utf8').trim().split(/\r?\n/u).map(line => JSON.parse(line)).filter(event => event.type === 'claim')
}

test('two Python claims with the same revision commit one claim, while another board stays independent', async t => {
  const f = fixture(t)
  const { board, revision } = await f.create()
  writeFileSync(board + '.lock', '')  // Existing POSIX/legacy Windows lock files may be empty.
  const first = f.start(board, 'claim-held', ['claim', 'T1', 'first', '--expected-revision', String(revision)])
  await first.marker('held')

  const second = f.start(board, 'claim-waiter', ['claim', 'T1', 'second', '--expected-revision', String(revision)])
  await second.marker('started')
  const attempted = await second.marker('attempted')
  const other = await f.create('other.json')
  assert.equal((await f.command(other.board, 'claim', 'T1', 'independent', '--expected-revision', String(other.revision))).ok, true)

  // An unlocked regression is ordered to finish the second write before releasing the first.
  // A working lock is released after a real native non-blocking attempt reports contention.
  if (!attempted.busy) await second.done
  first.release()
  const results = (await Promise.all([first.done, second.done])).map(envelope)
  const events = claims(board)
  assert.deepEqual({ successes: results.filter(result => result.ok).length, errors: results.filter(result => !result.ok).map(result => result.error), claimEvents: events.length },
    { successes: 1, errors: ['stale_revision'], claimEvents: 1 })
  assert.equal(attempted.busy, true, 'the second process must observe the first process holding the native lock')
  if (process.platform === 'win32') assert.equal(statSync(board + '.lock').size, 1)
  const shown = await f.command(board, 'show', 'T1')
  assert.equal(shown.revision, revision + 1)
  assert.equal(shown.data.task.status, 'running')
  assert.equal(shown.data.task.owner, 'first')
  assert.equal(events[0].args.owner, 'first')
})

test('leaving the lock context lets a waiting claim finish before the holder exits', async t => {
  const f = fixture(t)
  const { board, revision } = await f.create()
  const holder = f.start(board, 'hold')
  await holder.marker('held')
  const waiter = f.start(board, 'claim-waiter', ['claim', 'T1', 'next', '--expected-revision', String(revision)])
  await waiter.marker('started')
  const attempted = await waiter.marker('attempted')
  holder.release()
  await holder.marker('released')
  const result = envelope(await waiter.done)
  assert.equal(result.ok, true)
  assert.equal(result.revision, revision + 1)
  assert.equal(attempted.busy, true)
  assert.equal(holder.process.exitCode, null, 'unlock must not depend on process exit')
  assert.equal(holder.process.signalCode, null)
  assert.equal(claims(board).length, 1)
  holder.release()
  const exited = await holder.done
  assert.equal(exited.code, 0)
  assert.equal(exited.timedOut, false)
})

test('killing a claim while it holds the lock lets another process claim the unchanged revision', async t => {
  const f = fixture(t)
  const { board, revision } = await f.create()
  const first = f.start(board, 'claim-held', ['claim', 'T1', 'crashed', '--expected-revision', String(revision)])
  await first.marker('held')
  const second = f.start(board, 'claim-waiter', ['claim', 'T1', 'replacement', '--expected-revision', String(revision)])
  await second.marker('started')
  const attempted = await second.marker('attempted')
  first.process.kill('SIGKILL')
  const exited = await first.done
  assert.equal(exited.timedOut, false)
  assert.ok(exited.code !== 0 || exited.signal !== null)
  assert.equal(exited.messages.some(message => message.ok === true), false)
  const result = envelope(await second.done)
  assert.equal(attempted.busy, true)
  assert.equal(result.ok, true)
  assert.equal(result.revision, revision + 1)
  const shown = await f.command(board, 'show', 'T1')
  assert.equal(shown.data.task.owner, 'replacement')
  assert.equal(shown.data.task.status, 'running')
  const events = claims(board)
  assert.equal(events.length, 1)
  assert.equal(events[0].args.owner, 'replacement')
})

for (const disabled of ['1', '0']) {
  test(`TASKBOARD_DISABLE_FLOCK=${disabled} explicitly leaves commands unlocked`, async t => {
    const f = fixture(t)
    const { board, revision } = await f.create()
    const holder = f.start(board, 'hold')
    await holder.marker('held')
    const bypass = f.start(board, 'claim-waiter', ['claim', 'T1', 'opt-out', '--expected-revision', String(revision)], { TASKBOARD_DISABLE_FLOCK: disabled })
    assert.equal((await bypass.marker('attempted')).busy, true)
    assert.equal(envelope(await bypass.done).ok, true)
    assert.equal(holder.process.exitCode, null)
    holder.release()
    await holder.marker('released')
    holder.release()
    assert.equal((await holder.done).code, 0)
    assert.equal(claims(board).length, 1)
  })
}

test('an unavailable lock backend refuses a command without changing the board or event stream', async t => {
  const f = fixture(t)
  const { board, revision } = await f.create()
  const before = [readFileSync(board, 'utf8'), readFileSync(board + '.events.jsonl', 'utf8')]
  const result = envelope(await f.start(board, 'no-backend', ['claim', 'T1', 'refused', '--expected-revision', String(revision)]).done)
  assert.equal(result.ok, false)
  assert.equal(result.error, 'lock_unavailable')
  assert.deepEqual([readFileSync(board, 'utf8'), readFileSync(board + '.events.jsonl', 'utf8')], before)
})

test('failure to open a lock refuses a command without changing the board or event stream', async t => {
  const f = fixture(t)
  const { board, revision } = await f.create()
  const before = [readFileSync(board, 'utf8'), readFileSync(board + '.events.jsonl', 'utf8')]
  rmSync(board + '.lock')
  mkdirSync(board + '.lock')
  const result = await f.command(board, 'claim', 'T1', 'refused', '--expected-revision', String(revision))
  assert.equal(result.ok, false)
  assert.ok(['lock_failed', 'unrecoverable'].includes(result.error))
  assert.deepEqual([readFileSync(board, 'utf8'), readFileSync(board + '.events.jsonl', 'utf8')], before)
})
