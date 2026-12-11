import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { registerExpertTools } from '../lib/tools.js'
import { acquireCwdWriteLock } from '../lib/cwd-lock.js'
import { identityFixture } from './identity-fixture.mjs'

const taskboard = fileURLToPath(new URL('../skills/expert-orchestration/tools/taskboard.py', import.meta.url))
const python = process.env.DSH_EXPERT_ORCHESTRATOR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const output = [{ type: 'text', text: 'implemented' }]

async function fixture(t, { continuable = false, activation = false, autoClaim = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'expert-tools-policy-'))
  const identity = await identityFixture(t, root)
  if (continuable || activation) identity.child('child')
  for (const [key, value] of Object.entries({
    DSH_HOME: root, CLAUDE_CONFIG_DIR: join(root, '.claude'),
    DSH_EXPERT_ORCHESTRATOR_PYTHON: python, DSH_EXPERT_AUTOCLAIM: '1',
    DSH_EXPERT_PROFILES: '1', DSH_EXPERT_RESUME: continuable ? '1' : '0',
    DSH_EXPERT_CWD_LOCK: '1', DSH_EXPERT_IDLE_RECLAIM: '0', DSH_EXPERT_TOOL_BUDGET: '0',
  })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const merged = join(root, 'expert-sources', 'merged')
  mkdirSync(merged, { recursive: true })
  writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core: ['backend-engineer', 'project-manager'].map(name => ({ name, file: name + '.md' })) }))
  const board = join(root, '.expert-taskboards', 'tasks.json')
  const profile = join(root, 'expert-profiles.json')
  const events = new EventEmitter()
  const registered = new Map()
  const starts = []
  const start = (...args) => {
    const binding = args[continuable || activation ? 0 : 1]?.request ?? args[continuable || activation ? 0 : 1]
    if (/Implement T[12]\./u.test(binding.prompt?.[0]?.text ?? '') && existsSync(board)) {
      const id = binding.prompt[0].text.match(/Implement (T[12])/u)[1]
      assert.equal(JSON.parse(readFileSync(board, 'utf8')).tasks[id].status, 'running', 'Claim must be committed before expert startup')
    }
    starts.push(args)
    if (continuable) {
      events.emit('subagent/end', { id: 'child', stopReason: 'completed', lastAssistantMessage: output })
      return { childId: 'child' }
    }
    return { ...(activation ? { childId: 'child' } : {}), result: Promise.resolve({ stopReason: 'completed', output }) }
  }
  registerExpertTools({
    get: name => identity.ctx.get(name),
    tools: { register: tool => registered.set(tool.name, tool) },
    on(event, listener) { events.on(event, listener); return () => events.off(event, listener) },
    subagents: {
      getProvider: () => ({ capabilities: { persona: true, toolFilter: true }, ...(continuable ? { prepareContinuable() {} } : {}) }),
      ...(continuable ? { startActivation: start, sendMessage() { throw new Error('Unexpected continuation') } } : activation ? { startActivation: start } : { start }),
    },
  }, { dst: root, autoClaim, profilesPaths: { homePath: profile, projectPath: join(root, '.dsh', 'expert-profiles.json') }, getExpertContentImpl: () => ({ content: 'Complete the delegated task.' }) })
  const exec = { agent: identity.parent, signal: new AbortController().signal }
  const run = (args = {}) => registered.get('summon_expert').execute({ expert: 'backend-engineer', task: 'Implement T1.', ...args }, exec)
  const batch = experts => registered.get('summon_experts').execute({ experts }, exec)
  const command = (...args) => JSON.parse(childProcess.execFileSync(python, ['-I', '-B', taskboard, '--board', board, '--json', ...args], { encoding: 'utf8', cwd: root }))
  const create = (...args) => { mkdirSync(join(root, '.expert-taskboards'), { recursive: true }); return command('create', 'Implementation', ...args) }
  return { root, board, profile, starts, registered, exec, run, batch, command, create }
}

// Intercept only the subprocess transport; board reads, CAS validation and writes still use taskboard.py.
function observeBoardCalls(t, transform = args => args, reply = (args, error, stdout, stderr) => [error, stdout, stderr]) {
  const original = childProcess.execFile
  const calls = []
  const mock = t.mock.method(childProcess, 'execFile', (file, args, options, callback) => {
    calls.push([...args])
    return original(file, transform([...args]), options, (error, stdout, stderr) => callback(...reply(args, error, stdout, stderr)))
  })
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
  return calls
}

function refused(value, code) {
  assert.equal(value.ok, false)
  assert.equal(value.refusal?.code, code)
  assert.equal(typeof value.refusal.message, 'string')
  assert.match(value.error, /拒绝|无法确认/u)
}

for (const continuable of [false, true]) {
  test(`a ${continuable ? 'continuable' : 'one-shot'} summon never dispatches an unapproved draft`, async t => {
    const f = await fixture(t, { continuable })
    f.create('--draft')
    const calls = observeBoardCalls(t)
    const result = await f.run()
    assert.equal(f.starts.length, 0)
    refused(result, 'task_not_ready')
    assert.match(result.error, /T1.*draft/u)
    assert.equal(calls.some(args => args.includes('claim')), false)
    assert.equal(f.command('show', 'T1').data.task.status, 'draft')
    assert.equal(existsSync(join(f.root, '.expert-bus', 'cwd-write.lock')), false)
  })
}

for (const [continuable, activation] of [[false, false], [false, true], [true, true]]) {
  test(`task metadata reaches a ${continuable ? 'continuable' : activation ? 'activation' : 'legacy one-shot'} expert request`, async t => {
    const f = await fixture(t, { continuable, activation, autoClaim: false })
    const result = await f.run({ task: 'Extract the record ids.', readOnly: true, taskKind: 'extraction', taskComplexity: 'simple' })
    assert.match(result.answer, /implemented/u)
    const spec = f.starts[0][continuable || activation ? 0 : 1]
    assert.deepEqual((spec.request ?? spec).task, { kind: 'extraction', complexity: 'simple' })
  })
}

test('task metadata remains distinct for each expert in a batch', async t => {
  const f = await fixture(t, { autoClaim: false })
  const result = await f.batch([
    { expert: 'backend-engineer', task: 'Plan the interface.', readOnly: true, taskKind: 'planning', taskComplexity: 'complex' },
    { expert: 'project-manager', task: 'Select one row.', readOnly: true, taskKind: 'selection', taskComplexity: 'simple' },
  ])
  assert.deepEqual(result.results.map(item => item.ok), [true, true])
  assert.deepEqual(f.starts.map(args => args[1].task), [
    { kind: 'planning', complexity: 'complex' }, { kind: 'selection', complexity: 'simple' },
  ])
})

for (const [classification, validation] of [
  [{ taskKind: 'extraction' }, 'pair'], [{ taskComplexity: 'simple' }, 'pair'],
  [{ taskKind: 'unknown', taskComplexity: 'simple' }, 'schema'],
  [{ taskKind: 'extraction', taskComplexity: 'unknown' }, 'schema'],
  [{ taskKind: null, taskComplexity: 'simple' }, 'schema'],
]) {
  test(`task classification rejects before dispatch: ${JSON.stringify(classification)}`, async t => {
    const f = await fixture(t, { autoClaim: false })
    const args = { expert: 'backend-engineer', task: 'Read the input.', readOnly: true, ...classification }
    await assert.rejects(f.run(args), /taskKind|taskComplexity/u)
    if (validation === 'schema') {
      await assert.rejects(f.batch([args]), /taskKind|taskComplexity/u)
    } else {
      const batch = await f.batch([args])
      assert.equal(batch.results[0].ok, false)
      assert.match(batch.results[0].error, /taskKind and taskComplexity must be supplied together/u)
    }
    assert.equal(f.starts.length, 0)
  })
}

for (const status of ['pending', 'running', 'done', 'failed', 'rejected', 'escalated']) {
  test(`an explicit implementation task in ${status} never dispatches`, async t => {
    const f = await fixture(t)
    mkdirSync(join(f.root, '.expert-taskboards'))
    writeFileSync(f.board, JSON.stringify({ seq: 1, revision: 0, tasks: { T1: { id: 'T1', title: 'Implementation', owner: '', dep: [], desc: '', status, created: 1, updated: 1, summary: '', fail: '' } } }))
    const result = await f.run()
    assert.equal(f.starts.length, 0)
    refused(result, 'task_not_ready')
  })
}

for (const state of ['missing', 'ready']) {
  test(`a ready task with a ${state} dependency never dispatches`, async t => {
    const f = await fixture(t)
    mkdirSync(join(f.root, '.expert-taskboards'))
    const row = (id, dep = []) => ({ id, title: id, owner: '', dep, desc: '', status: 'ready', created: 1, updated: 1, summary: '', fail: '' })
    writeFileSync(f.board, JSON.stringify({ seq: 2, revision: 0, tasks: { T1: row('T1', ['T2']), ...(state === 'ready' ? { T2: row('T2') } : {}) } }))
    const calls = observeBoardCalls(t)
    const result = await f.run()
    assert.equal(f.starts.length, 0)
    refused(result, 'task_dependencies_unsatisfied')
    assert.equal(calls.some(args => args.includes('claim')), false)
  })
}

for (const count of [0, 2]) {
  test(`an implementation binding requires exactly one board, not ${count}`, async t => {
    const f = await fixture(t)
    if (count) { f.create(); writeFileSync(join(f.root, '.expert-taskboards', 'other.json'), '{}') }
    const calls = observeBoardCalls(t)
    const result = await f.run()
    assert.equal(f.starts.length, 0)
    refused(result, 'taskboard_unavailable')
    assert.equal(calls.length, 0)
  })
}

test('a failed CAS claim returns the refusal and does not dispatch', async t => {
  const f = await fixture(t)
  f.create()
  const calls = observeBoardCalls(t, args => {
    if (args.includes('claim')) {
      const index = args.indexOf('--expected-revision')
      assert.notEqual(index, -1, 'A mandatory CAS revision must be supplied')
      args[index + 1] = '999999'
    }
    return args
  })
  const result = await f.run()
  assert.equal(f.starts.length, 0)
  refused(result, 'task_claim_failed')
  assert.match(result.error, /stale_revision/u)
  assert.equal(calls.filter(args => args.includes('claim')).length, 1)
  assert.equal(f.command('show', 'T1').data.task.status, 'ready')
})

for (const mode of ['bad-json', 'missing-revision', 'claim-unknown']) {
  test(`untrusted taskboard ${mode} cannot dispatch an implementation`, async t => {
    const f = await fixture(t)
    f.create()
    const calls = observeBoardCalls(t, undefined, (args, error, stdout, stderr) => {
      if (!error && (args.includes('list') || args.includes('show')) && mode !== 'claim-unknown') {
        const value = JSON.parse(stdout)
        if (mode === 'missing-revision') delete value.revision
        return [error, mode === 'bad-json' ? 'not-json' : JSON.stringify(value), stderr]
      }
      if (!error && args.includes('claim') && mode === 'claim-unknown') return [null, '{}', stderr]
      return [error, stdout, stderr]
    })
    const result = await f.run()
    assert.equal(f.starts.length, 0)
    refused(result, mode === 'claim-unknown' ? 'task_claim_failed' : 'taskboard_invalid')
    if (mode !== 'claim-unknown') assert.equal(calls.some(args => args.includes('claim')), false)
  })
}

test('an approved ready task with completed dependencies is CAS-claimed before dispatch even when auto-claim is disabled', async t => {
  const f = await fixture(t, { autoClaim: false })
  f.create()
  f.command('claim', 'T1', 'predecessor')
  f.command('done', 'T1', 'completed')
  f.create('--draft', '--dep', 'T1')
  f.command('approve', 'T2')
  process.env.DSH_EXPERT_AUTOCLAIM = '0'
  const calls = observeBoardCalls(t)
  const result = await f.run({ task: 'Implement T2.' })
  assert.equal(f.starts.length, 1)
  assert.match(result.answer, /implemented/u)
  const claim = calls.find(args => args.includes('claim'))
  assert.ok(claim)
  assert.notEqual(claim.indexOf('--expected-revision'), -1)
  assert.equal(f.command('show', 'T2').data.task.owner, 'backend-engineer')
  assert.equal(f.command('show', 'T2').data.task.status, 'running')
})

test('independent ready tasks in one batch are claimed without conflicting on the board revision', async t => {
  const f = await fixture(t)
  f.create()
  f.create()
  process.env.DSH_EXPERT_CWD_LOCK = '0'
  const original = childProcess.execFile
  const calls = []
  // Resolve each subprocess snapshot before yielding, so both pool workers observe the same revision without coordination.
  const mock = t.mock.method(childProcess, 'execFile', (file, args, options, callback) => {
    calls.push([...args])
    try { callback(null, childProcess.execFileSync(file, args, options), '') }
    catch (error) { callback(error, error.stdout ?? '', error.stderr ?? '') }
  })
  syncBuiltinESMExports()
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports() })
  const result = await f.batch([
    { expert: 'backend-engineer', task: 'Implement T1.' },
    { expert: 'backend-engineer', task: 'Implement T2.' },
  ])
  assert.deepEqual(result.results.map(item => item.ok), [true, true])
  assert.equal(f.starts.length, 2)
  assert.equal(calls.filter(args => args.includes('claim')).length, 2)
})

test('a batch cannot dispatch the same explicit implementation task twice', async t => {
  const f = await fixture(t)
  f.create()
  const result = await f.batch([
    { expert: 'backend-engineer', task: 'Implement T1.' },
    { expert: 'backend-engineer', task: 'Implement T1 again.' },
  ])
  assert.equal(f.starts.length, 1)
  assert.equal(result.results.filter(item => item.ok).length, 1)
  refused(result.results.find(item => !item.ok), 'task_already_bound')
})

for (const args of [
  { task: 'Inspect T1.', readOnly: true },
  { expert: 'project-manager', task: '只规划不执行：为 T1 拟定实施计划。' },
  { task: 'Implement this small change without a board binding.' },
]) {
  test(`free/read-only/planning summon keeps dispatch behavior: ${args.task}`, async t => {
    const f = await fixture(t, { autoClaim: false })
    const calls = observeBoardCalls(t)
    const result = await f.run(args)
    assert.equal(f.starts.length, 1)
    assert.match(result.answer, /implemented/u)
    assert.equal(calls.length, 0)
  })
}

test('missing optional profile files retain the default tool policy', async t => {
  const f = await fixture(t)
  const result = await f.run({ task: 'Implement a small change.' })
  assert.equal(f.starts.length, 1)
  assert.match(result.answer, /implemented/u)
  assert.equal('allow' in f.starts[0][1].toolFilter, false)
})

test('an inconclusive existence probe cannot discard an existing permission profile', async t => {
  const f = await fixture(t)
  writeFileSync(f.profile, JSON.stringify({ experts: { 'backend-engineer': { tools: { allow: ['read'] } } } }))
  const originalExists = fs.existsSync
  t.mock.method(fs, 'existsSync', path => path === f.profile ? false : originalExists(path))
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  const result = await f.run({ task: 'Implement a small change.' })
  assert.match(result.answer, /implemented/u)
  assert.deepEqual(f.starts[0][1].toolFilter.allow, ['read'])
})

for (const broken of ['invalid-json', 'unreadable', 'invalid-permissions', 'invalid-root', 'missing-experts']) {
  test(`an existing ${broken} ordinary profile fails closed without dispatch`, async t => {
    const f = await fixture(t)
    if (broken === 'unreadable') mkdirSync(f.profile)
    else writeFileSync(f.profile, broken === 'invalid-json' ? '{' : broken === 'invalid-root' ? '[]' : broken === 'missing-experts' ? '{}' : JSON.stringify({ experts: { 'backend-engineer': { tools: { allow: 'read' } } } }))
    const result = await f.run({ task: 'Implement a small change.' })
    assert.equal(f.starts.length, 0)
    refused(result, 'expert_profile_unavailable')
    assert.equal(existsSync(join(f.root, '.expert-bus', 'cwd-write.lock')), false)
  })
}

for (const entry of [
  { tools: { deny: ['write', 7] } }, { tools: 'read' }, { skills: 'read' }, { mcp: 'trusted' }, 'not-an-object',
  { tools: { allow: ['read'], dney: ['write'] } },
]) {
  test('an invalid ordinary profile entry cannot silently remove permission limits: ' + JSON.stringify(entry), async t => {
    const f = await fixture(t)
    writeFileSync(f.profile, JSON.stringify({ experts: { 'backend-engineer': entry } }))
    const result = await f.run({ task: 'Implement a small change.' })
    assert.equal(f.starts.length, 0)
    refused(result, 'expert_profile_unavailable')
  })
}

test('a valid profile still narrows tools and keeps project override semantics', async t => {
  const f = await fixture(t)
  writeFileSync(f.profile, JSON.stringify({ experts: { 'backend-engineer': { tools: { allow: ['read'] } } } }))
  const project = join(f.root, '.dsh')
  mkdirSync(project)
  writeFileSync(join(project, 'expert-profiles.json'), JSON.stringify({ experts: { 'backend-engineer': { tools: { allow: ['edit'] } } } }))
  const result = await f.run({ task: 'Implement a small change.' })
  assert.equal(f.starts.length, 1)
  assert.match(result.answer, /implemented/u)
  assert.deepEqual(f.starts[0][1].toolFilter.allow, ['edit'])
})

test('a ready implementation still dispatches through the continuable path after claim', async t => {
  const f = await fixture(t, { continuable: true })
  f.create('--draft')
  f.command('approve', 'T1')
  const result = await f.run()
  assert.equal(f.starts.length, 1)
  assert.match(result.answer, /implemented/u)
  assert.equal(f.command('show', 'T1').data.task.status, 'running')
})

test('the existing origin-chain refusal still prevents claim and dispatch', async t => {
  const f = await fixture(t)
  f.create()
  const calls = observeBoardCalls(t)
  const chain = JSON.stringify([{ n: 'backend-engineer', c: f.root }])
  await assert.rejects(f.run({ task: 'Implement T1.\n<!-- origin-chain: ' + chain + ' -->' }), /委派链环路拒绝/u)
  assert.equal(f.starts.length, 0)
  assert.equal(calls.length, 0)
  assert.equal(f.command('show', 'T1').data.task.status, 'ready')
})

test('the existing cwd writer lock still rejects before claim or dispatch', async t => {
  const f = await fixture(t)
  f.create()
  const lock = acquireCwdWriteLock({ cwd: f.root, expert: 'another-expert' })
  assert.equal(lock.ok, true)
  t.after(() => lock.release())
  const calls = observeBoardCalls(t)
  await assert.rejects(f.run(), /写锁|另一.*专家/u)
  assert.equal(f.starts.length, 0)
  assert.equal(calls.length, 0)
  assert.equal(f.command('show', 'T1').data.task.status, 'ready')
})

test('a taskboard budget interruption cannot be ignored by implementation dispatch', async t => {
  const f = await fixture(t)
  f.create()
  f.command('claim', 'T1', 'backend-engineer')
  f.command('watchdog', '--window-sec', '0', '--max-nudges', '0')
  process.env.DSH_EXPERT_TOOL_BUDGET = '1'
  for (const key of ['DSH_EXPERT_TOOL_BUDGET_ALARM', 'DSH_EXPERT_TOOL_BUDGET_WRAPUP', 'DSH_EXPERT_TOOL_BUDGET_INTERRUPT']) {
    const previous = process.env[key]
    process.env[key] = '1'
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const result = await f.run()
  assert.equal(f.starts.length, 0)
  refused(result, 'task_claim_failed')
  assert.match(result.error, /budget_interrupted/u)
  assert.equal(f.command('show', 'T1').data.task.status, 'ready')
})

test('a failing later claim reports earlier committed claims without dispatch or rollback', async t => {
  const f = await fixture(t)
  f.create()
  f.create()
  observeBoardCalls(t, args => {
    if (args.includes('claim') && args.includes('T2')) args[args.indexOf('--expected-revision') + 1] = '999999'
    return args
  })
  const result = await f.run({ task: 'Implement T1 and T2.' })
  assert.equal(f.starts.length, 0)
  refused(result, 'task_claim_failed')
  assert.deepEqual(result.refusal.claimedTaskIds, ['T1'])
  assert.equal(f.command('show', 'T1').data.task.status, 'running')
  assert.equal(f.command('show', 'T2').data.task.status, 'ready')
})
