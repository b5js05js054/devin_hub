import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { registerExpertTools } from '../lib/tools.js'

const notice = '[Automated safety check interrupted this reply — please rephrase slightly and retry.]'
const task = { expert: 'receipt-reviewer', task: 'Review the sample.', readOnly: true }
const text = value => [{ type: 'text', text: value }]

function register(t, host) {
  const root = mkdtempSync(join(tmpdir(), 'summon-interruption-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [key, value] of Object.entries({ DSH_HOME: root, CLAUDE_CONFIG_DIR: join(root, '.claude'), DSH_EXPERT_RESUME: '1' })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const merged = join(root, 'expert-sources', 'merged')
  mkdirSync(merged, { recursive: true })
  const core = [task.expert, 'receipt-peer'].map(name => ({ name, file: name + '.md' }))
  writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core }))
  const tools = new Map()
  registerExpertTools({ ...host, tools: { register: tool => tools.set(tool.name, tool) } }, {
    dst: root, autoClaim: false, getExpertContentImpl: () => ({ content: 'Review the sample.' }),
  })
  const exec = { agent: { id: 'parent', session: { header: { cwd: root } } }, signal: new AbortController().signal }
  return { tools, exec }
}

const provider = { capabilities: { persona: true, toolFilter: true } }

test('a one-shot summon rejects a completed reply containing only the relay interruption notice', async t => {
  const { tools, exec } = register(t, { subagents: {
    getProvider: () => provider,
    start: () => ({ result: Promise.resolve({ stopReason: 'completed', output: text(notice) }) }),
  } })
  await assert.rejects(tools.get('summon_expert').execute(task, exec), /已中断/u)
})

// Earlier hosts put the final text in output; current activations publish lastAssistantMessage.
function continuable(t, first, second) {
  const events = new EventEmitter()
  const id = 'reviewer-child'
  const start = () => {
    events.emit('subagent/end', { id, ...first })
    return { childId: id }
  }
  const sendMessage = t.mock.fn(() => {
    assert.ok(second, 'Unexpected continuation after safety interruption')
    events.emit('subagent/end', { id, ...second })
  })
  const { tools, exec } = register(t, {
    on(event, fn) { events.on(event, fn); return () => events.off(event, fn) },
    subagents: {
      getProvider: () => ({ ...provider, prepareContinuable() {} }),
      ...('output' in first ? { start, startContinuable: start } : { startActivation: start }),
      sendMessage,
    },
  })
  return { run: () => tools.get('summon_expert').execute(task, exec), sendMessage }
}

for (const [reason, field] of [['completed', 'lastAssistantMessage'], ['error', 'output'], ['max-tokens', 'lastAssistantMessage']]) {
  test(`a continuable ${reason} settlement with only the safety notice sends no follow-up (${field})`, async t => {
    const child = continuable(t, { stopReason: reason, [field]: text(notice) })
    await assert.rejects(child.run(), /已中断/u)
    assert.equal(child.sendMessage.mock.callCount(), 0)
  })
}

test('an aborted settlement reports cancellation even if it retained the safety notice', async t => {
  const child = continuable(t, { stopReason: 'aborted', lastAssistantMessage: text(notice) })
  await assert.rejects(child.run(), error => {
    assert.match(error.message, /已取消/u)
    assert.doesNotMatch(error.message, /安全检查|rephrase|重跑/u)
    return true
  })
  assert.equal(child.sendMessage.mock.callCount(), 0)
})

test('an explicit refusal on the resumed turn stops without proposing another expert', async t => {
  const child = continuable(t,
    { stopReason: 'error', lastAssistantMessage: text('Temporary transport failure.') },
    { stopReason: 'refusal', lastAssistantMessage: text('I decline this task.') },
  )
  await assert.rejects(child.run(), error => {
    assert.match(error.message, /refusal/u)
    assert.doesNotMatch(error.message, /重跑/u)
    return true
  })
  assert.equal(child.sendMessage.mock.callCount(), 1)
})

for (const [label, output, expected] of [
  ['preceding text', [...text('The sample includes '), ...text(notice)], 'The sample includes ' + notice],
  ['following text', [...text(notice), ...text('\nThis is a quote.')], notice + '\nThis is a quote.'],
  ['a tool call beside a quoted notice', [{ type: 'tool-call', id: 'action', name: 'read', arguments: '{}' }, ...text('Example: ' + notice)], 'Example: ' + notice],
  ['ordinary text', text('Sample reviewed.'), 'Sample reviewed.'],
  ['empty legacy output', [], ''],
]) {
  test(`preserves the expert answer with ${label}`, async t => {
    const child = continuable(t, { stopReason: 'completed', lastAssistantMessage: output })
    assert.deepEqual(await child.run(), { expert: task.expert, answer: expected })
  })
}

test('tool-call metadata cannot make a standalone safety notice a deliverable or permit a retry', async t => {
  const output = [{ type: 'tool-call', id: 'action', name: 'read', arguments: '{}' }, ...text(notice)]
  const child = continuable(t, { stopReason: 'error', lastAssistantMessage: output })
  await assert.rejects(child.run(), /已中断/u)
  assert.equal(child.sendMessage.mock.callCount(), 0)
})

test('identifies the complete visible notice split into text blocks and surrounded by whitespace', async t => {
  const output = [{ type: 'reasoning', text: 'fixture' }, ...text(' \n' + notice.slice(0, 20)), ...text(notice.slice(20) + '\n')]
  const child = continuable(t, { stopReason: 'completed', lastAssistantMessage: output })
  await assert.rejects(child.run(), /已中断/u)
  assert.equal(child.sendMessage.mock.callCount(), 0)
})

test('a nested single summon settles its job as failed and a team preserves its other answer', async t => {
  const runs = new Map()
  const { tools, exec } = register(t, {
    get: name => name === 'jobs' ? {
      start(spec) {
        const id = `job-${runs.size + 1}`
        runs.set(id, spec.run().done)
        return id
      },
    } : undefined,
    subagents: {
      getProvider: () => provider,
      start: (_provider, request) => ({ result: Promise.resolve({ stopReason: 'completed',
        output: text(request.label === 'expert:receipt-peer' ? 'Peer reviewed the sample.' : notice),
      }) }),
    },
  })
  const nested = { ...exec, parent: Symbol(), callId: 'summon', rootCallId: 'dispatch' }
  const single = await tools.get('summon_expert').execute(task, nested)
  assert.equal(single.kind, 'background')
  const failed = await runs.get(single.jobId)
  assert.equal(failed.status, 'failed')
  assert.match(failed.detail, /已中断/u)
  assert.doesNotMatch(failed.detail, /rephrase|重跑/u)

  const team = tools.get('summon_experts')
  const args = { experts: [task, { ...task, expert: 'receipt-peer' }] }
  const direct = await team.execute(args, exec)
  const [interrupted, peer] = direct.results
  assert.equal(interrupted.ok, false)
  assert.match(interrupted.error, /已中断/u)
  assert.deepEqual(peer, { expert: 'receipt-peer', ok: true, answer: 'Peer reviewed the sample.' })
  assert.match(team.output.render(args, direct)[0].text, /receipt-reviewer: 失败（.*已中断/u)
  const receipt = await team.execute(args, nested)
  const collected = await runs.get(receipt.jobId)
  assert.equal(collected.status, 'completed')
  assert.deepEqual(JSON.parse(collected.result), direct)
})
